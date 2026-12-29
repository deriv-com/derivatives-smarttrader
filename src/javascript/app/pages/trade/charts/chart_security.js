// Hardening for @deriv-com/webtrader-charts, which is archived upstream and can no longer be patched.
//
// Users can import chart templates from a JSON file, so template contents are untrusted. Indicator
// options from a template are concatenated into Highcharts axis titles and series names, and
// Highcharts 5 turns any tag carrying href="..." in that text into a clickable
// onclick="location.href=..." handler, so a javascript: URL runs on click (H1 #4241972).
const ChartSecurity = (() => {
    const TEMPLATES_STORAGE_KEY = 'webtrader-charts-templates';

    const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

    const containsMarkup = (value) => {
        if (typeof value === 'string') return /[<>]/.test(value);
        if (Array.isArray(value)) return value.some(containsMarkup);
        if (isPlainObject(value)) {
            return Object.keys(value).some(key => containsMarkup(key) || containsMarkup(value[key]));
        }
        return false;
    };

    // Highcharts 5 matches /<.*href="([^"]+)".*>/ on each text span. Remove every href=" so that it
    // can never match; repeat because removing one occurrence can join the text around it into another.
    const stripHref = (text) => {
        let result = text;
        while (result.indexOf('href="') !== -1) {
            result = result.split('href="').join('');
        }
        return result;
    };

    // The library instantiates indicators with `new window[id.toUpperCase()]`, so only allow ids that
    // resolve to one of its indicator classes.
    const isKnownIndicator = (id) => {
        if (typeof id !== 'string' || !/^[a-z0-9]+$/i.test(id)) return false;
        const IndicatorBase = window.IndicatorBase;
        const Indicator     = window[/^cdl/i.test(id) ? 'CDL' : id.toUpperCase()];
        return typeof IndicatorBase === 'function'
            && typeof Indicator === 'function'
            && Indicator.prototype instanceof IndicatorBase;
    };

    // JSON.parse keeps these as own keys, and Highcharts.merge would copy their contents onto shared
    // prototypes, so no part of a template may contain them.
    const RESERVED_KEYS = ['__proto__', 'constructor', 'prototype'];

    const hasReservedKey = value => !!value && typeof value === 'object'
        && Object.keys(value).some(key => RESERVED_KEYS.includes(key) || hasReservedKey(value[key]));

    const matches = regex => value => typeof value === 'string' && regex.test(value);

    // Sliders and text inputs can store numbers as strings.
    const isNumeric   = value => Number.isFinite(value) || matches(/^-?(\d+\.?\d*|\.\d+)$/)(value);
    const isColour    = matches(/^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d\s.,]+\))$/i);
    const isDashStyle = matches(/^(Solid|(Short|Long)?(Dash|Dot|DashDot|DashDotDot))$/);
    const isSymbol    = matches(/^[\w.-]+$/);

    // Every key must be listed in checks, and its value must pass.
    const hasOnly = (object, checks) => isPlainObject(object)
        && Object.keys(object).every(key =>
            Object.prototype.hasOwnProperty.call(checks, key) && checks[key](object[key]));

    const isListOf = checks => value => Array.isArray(value) && value.every(item => hasOnly(item, checks));

    const isLevels = isListOf({
        color    : isColour,
        dashStyle: isDashStyle,
        dashUrl  : matches(/^url\((data:image\/[^()<>]+|undefined)\)$/),
        label    : label => hasOnly(label, { text: isNumeric }),
        value    : isNumeric,
        width    : isNumeric,
    });

    const isPlotBands = isListOf({ color: isColour, from: isNumeric, to: isNumeric });

    // The option names used in the library's indicators-config.js, and the values its settings can produce.
    const INDICATOR_OPTION_CHECKS = [
        [/^levels$/, isLevels],
        [/^plotBands$/, isPlotBands],
        [/^cdlIndicatorCode$/, matches(/^cdl\w+$/i)],
        [/^onSeriesID$/, isSymbol],
        [/^dashStyle$/, isDashStyle],
        [/^(ma|\w+Ma)Type$/, matches(/^[A-Z0-9]{2,6}$/)],
        [/^(stroke|\w+Stroke|\w+Color)$/, isColour],
        [/^(period|\w+Period|strokeWidth|width|appliedTo|devUp|devDn|acceleration|maximum|vFactor|fastLimit|slowLimit|offset|sigma|multiplier|numberOfBars)$/, isNumeric],
    ];

    const isValidIndicatorOptions = options => isPlainObject(options)
        && Object.keys(options).every(key =>
            INDICATOR_OPTION_CHECKS.some(([name, isValid]) => name.test(key) && isValid(options[key])));

    const isValidIndicator = indicator => isPlainObject(indicator)
        && isKnownIndicator(indicator.id)
        && isValidIndicatorOptions(indicator.options);

    const isValidOverlay = overlay => hasOnly(overlay, {
        symbol       : isSymbol,
        displaySymbol: value => typeof value === 'string',
        delay_amount : value => value === null || (Number.isFinite(value) && value >= 0),
    }) && 'symbol' in overlay && 'displaySymbol' in overlay;

    // Other top-level fields, e.g. instrumentName, are not used when a template is applied.
    const isValidTemplate = template => isPlainObject(template)
        && !hasReservedKey(template)
        && !containsMarkup(template)
        && matches(/^(candlestick|ohlc|line|linedot|dot|dotline|spline|table)$/)(template.type)
        && matches(/^(1t|[1235]m|10m|15m|30m|[1248]h|1d)$/)(template.timePeriod)
        && Array.isArray(template.indicators)
        && Array.isArray(template.overlays)
        && template.indicators.every(isValidIndicator)
        && template.overlays.every(isValidOverlay);

    // The library applies both uploaded and saved templates through this method. On upload it saves the
    // template and shows a success message right after, so throw to stop it from doing that.
    const guardTemplates = (chartWindow, onCheck) => {
        const applyChartOptions = chartWindow.apply_chart_options;
        chartWindow.apply_chart_options = function (dialog_id, template) {
            const is_valid = isValidTemplate(template);
            onCheck(is_valid);
            if (!is_valid) throw new Error('Invalid chart template');
            return applyChartOptions.call(this, dialog_id, template);
        };
    };

    const hardenHighcharts = (Highcharts) => {
        const SVGRenderer = Highcharts && Highcharts.SVGRenderer;
        if (!SVGRenderer || SVGRenderer.prototype.buildText.is_hardened) return;

        const buildText = SVGRenderer.prototype.buildText;
        const hardenedBuildText = function (wrapper, ...rest) {
            if (wrapper && typeof wrapper.textStr === 'string') {
                wrapper.textStr = stripHref(wrapper.textStr);
            }
            return buildText.call(this, wrapper, ...rest);
        };
        hardenedBuildText.is_hardened = true;
        SVGRenderer.prototype.buildText = hardenedBuildText;
    };

    // Must run after the library is loaded, since loading it defines Series.prototype.addIndicator.
    const guardIndicators = (Highcharts) => {
        const Series = Highcharts && Highcharts.Series;
        const addIndicator = Series && Series.prototype.addIndicator;
        if (typeof addIndicator !== 'function' || addIndicator.is_guarded) return;

        const guardedAddIndicator = function (indicator_id, options, ...rest) {
            if (!isKnownIndicator(indicator_id) || !isValidIndicatorOptions(options)) return undefined;
            return addIndicator.call(this, indicator_id, options, ...rest);
        };
        guardedAddIndicator.is_guarded = true;
        Series.prototype.addIndicator = guardedAddIndicator;
    };

    // Drop saved templates that fail validation, e.g. ones imported before these checks existed.
    const removeInvalidTemplates = () => {
        try {
            const templates = JSON.parse(window.localStorage.getItem(TEMPLATES_STORAGE_KEY));
            if (!Array.isArray(templates)) return;
            const valid_templates = templates.filter(isValidTemplate);
            if (valid_templates.length !== templates.length) {
                window.localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(valid_templates));
            }
        } catch (e) {
            // Storage unavailable or unreadable: nothing to clean up.
        }
    };

    return {
        containsMarkup,
        guardIndicators,
        guardTemplates,
        hardenHighcharts,
        isValidTemplate,
        removeInvalidTemplates,
        stripHref,
    };
})();

module.exports = ChartSecurity;
