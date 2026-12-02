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

    const isValidIndicatorOptions = options => isPlainObject(options) && !containsMarkup(options);

    const isValidIndicator = indicator => isPlainObject(indicator)
        && isKnownIndicator(indicator.id)
        && isValidIndicatorOptions(indicator.options)
        && !containsMarkup(indicator);

    const isValidOverlay = overlay => isPlainObject(overlay)
        && typeof overlay.symbol === 'string' && /^[\w.-]+$/.test(overlay.symbol)
        && typeof overlay.displaySymbol === 'string' && !containsMarkup(overlay.displaySymbol);

    const isValidTemplate = template => isPlainObject(template)
        && Array.isArray(template.indicators)
        && Array.isArray(template.overlays)
        && template.indicators.every(isValidIndicator)
        && template.overlays.every(isValidOverlay)
        && !containsMarkup(template);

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
        hardenHighcharts,
        isValidTemplate,
        removeInvalidTemplates,
        stripHref,
    };
})();

module.exports = ChartSecurity;
