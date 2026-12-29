const expect        = require('chai').expect;
const ChartSecurity = require('../chart_security');

const POC_PERIOD = '<a href="javascript:alert(1337)">14</a>';

const makeTemplate = (period = 14) => ({
    type      : 'line',
    timePeriod: '1t',
    indicators: [{
        id     : 'rsi',
        name   : 'Relative Strength Index',
        options: {
            period,
            strokeWidth: 1,
            stroke     : '#806C3D',
            dashStyle  : 'Solid',
            appliedTo  : 3,
            levels     : [{ color: '#806C3D', dashStyle: 'Dash', label: { text: 30 }, value: 30, width: 1 }],
        },
    }],
    overlays: [{ symbol: '1HZ100V', displaySymbol: 'Volatility 100 (1s) Index' }],
    random  : 1,
    name    : 'template',
});

describe('ChartSecurity', () => {
    before(() => {
        function IndicatorBase() {}
        function RSI() {}
        RSI.prototype = Object.create(IndicatorBase.prototype);
        function CDL() {}
        CDL.prototype = Object.create(IndicatorBase.prototype);
        Object.assign(window, { IndicatorBase, RSI, CDL, NOTANINDICATOR () {} });
    });

    after(() => {
        ['IndicatorBase', 'RSI', 'CDL', 'NOTANINDICATOR'].forEach(key => { delete window[key]; });
    });

    describe('.stripHref()', () => {
        it('removes href attributes Highcharts would turn into onclick handlers', () => {
            expect(ChartSecurity.stripHref(POC_PERIOD)).to.not.include('href="');
            expect(ChartSecurity.stripHref('<span>x href="javascript:alert(1)">')).to.not.include('href="');
        });

        it('cannot be bypassed by nesting', () => {
            expect(ChartSecurity.stripHref('<a hrhref="ef="javascript:alert(1)">x</a>')).to.not.include('href="');
        });

        it('leaves normal text alone', () => {
            expect(ChartSecurity.stripHref('RSI (14, CLOSE)')).to.eq('RSI (14, CLOSE)');
        });
    });

    describe('.isValidTemplate()', () => {
        it('accepts a normal template', () => {
            expect(ChartSecurity.isValidTemplate(makeTemplate())).to.eq(true);
        });

        it('rejects markup in indicator options (H1 #4241972 PoC)', () => {
            expect(ChartSecurity.isValidTemplate(makeTemplate(POC_PERIOD))).to.eq(false);
        });

        it('rejects markup in nested option values and keys', () => {
            const in_label = makeTemplate();
            in_label.indicators[0].options.levels[0].label.text = '<b>x</b>';
            expect(ChartSecurity.isValidTemplate(in_label)).to.eq(false);

            const in_key = makeTemplate();
            in_key.indicators[0].options['<img>'] = 1;
            expect(ChartSecurity.isValidTemplate(in_key)).to.eq(false);
        });

        it('rejects unknown indicator ids', () => {
            ['constructor', 'notanindicator', 'websocket', 'rsi;'].forEach((id) => {
                const template = makeTemplate();
                template.indicators[0].id = id;
                expect(ChartSecurity.isValidTemplate(template)).to.eq(false);
            });
        });

        it('accepts candlestick pattern indicators', () => {
            const template = makeTemplate();
            template.indicators.push({ id: 'cdl2crows', name: 'Two Crows', options: { cdlIndicatorCode: 'cdl2crows' } });
            expect(ChartSecurity.isValidTemplate(template)).to.eq(true);
        });

        it('rejects reserved keys at any depth', () => {
            // Replace a value in the JSON text, since JSON.parse keeps "__proto__" as an own key.
            const withValue = (target, value) => JSON.parse(JSON.stringify(makeTemplate()).replace(target, value));
            ['__proto__', 'constructor', 'prototype'].forEach((key) => {
                const reserved = `{"${key}":{"marker":1}}`;
                [
                    ['"#806C3D"', reserved],                              // indicator option
                    ['{"text":30}', `{"text":30,"${key}":{"marker":1}}`], // level label
                    ['"line"', reserved],                                 // chart type
                    ['"1t"', reserved],                                   // time period
                    ['"random":1', `"random":1,"other":[${reserved}]`],   // unknown field
                ].forEach(([target, value]) => {
                    expect(ChartSecurity.isValidTemplate(withValue(target, value)), `${key} in ${target}`).to.eq(false);
                });
            });
        });

        it('rejects unknown indicator options and options of the wrong type', () => {
            [
                { other: 1 },
                { period: {} },
                { period: 'abc' },
                { period: null },
                { stroke: { color: 'red' } },
                { stroke: 'url(#x)' },
                { dashStyle: 'Wavy' },
                { levels: {} },
                { levels: [{ value: 30, other: 1 }] },
                { levels: [{ value: 30, label: { text: 'abc' } }] },
                { levels: [{ value: 30, dashUrl: 'url(https://example.com/x.svg)' }] },
                { plotBands: [{ color: 'red', from: 1, to: {} }] },
            ].forEach((options) => {
                const template = makeTemplate();
                Object.assign(template.indicators[0].options, options);
                expect(ChartSecurity.isValidTemplate(template), JSON.stringify(options)).to.eq(false);
            });
        });

        it('accepts every kind of value the indicator settings can produce', () => {
            const template = makeTemplate();
            Object.assign(template.indicators[0].options, {
                period         : '14',
                devUp          : 2.5,
                offset         : -1,
                fastMaType     : 'TRIMA',
                onSeriesID     : 'main-series_1',
                signalStroke   : 'rgba(178, 191, 217, 0.3)',
                backgroundColor: 'rgb(11, 88, 162)',
                dashStyle      : 'LongDashDotDot',
                plotBands      : [{ color: 'rgba(1,2,3,0.5)', from: '30', to: 70 }],
                levels         : [{
                    color    : 'red',
                    dashStyle: 'ShortDot',
                    dashUrl  : 'url(data:image/svg+xml;charset=utf8,%3Csvg%3E)',
                    label    : { text: '-.5' },
                    value    : '-.5',
                    width    : '1',
                }],
            });
            expect(ChartSecurity.isValidTemplate(template)).to.eq(true);
        });

        it('only accepts chart types and time periods the chart supports', () => {
            const withFields = fields => ChartSecurity.isValidTemplate(Object.assign(makeTemplate(), fields));
            ['candlestick', 'ohlc', 'line', 'linedot', 'dot', 'dotline', 'spline', 'table'].forEach((type) => {
                expect(withFields({ type }), type).to.eq(true);
            });
            ['1t', '1m', '2m', '3m', '5m', '10m', '15m', '30m', '1h', '2h', '4h', '8h', '1d'].forEach((timePeriod) => {
                expect(withFields({ timePeriod }), timePeriod).to.eq(true);
            });
            [{ type: 'pie' }, { type: undefined }, { timePeriod: '7m' }, { timePeriod: 1 }].forEach((fields) => {
                expect(withFields(fields), JSON.stringify(fields)).to.eq(false);
            });
        });

        it('checks the overlay delay and rejects unknown overlay fields', () => {
            const withOverlay = fields => {
                const template = makeTemplate();
                Object.assign(template.overlays[0], fields);
                return ChartSecurity.isValidTemplate(template);
            };
            [{ delay_amount: 0 }, { delay_amount: 15 }, { delay_amount: null }].forEach((fields) => {
                expect(withOverlay(fields), JSON.stringify(fields)).to.eq(true);
            });
            [{ delay_amount: {} }, { delay_amount: -1 }, { delay_amount: '1' }, { other: 1 }].forEach((fields) => {
                expect(withOverlay(fields), JSON.stringify(fields)).to.eq(false);
            });
        });

        it('rejects invalid overlays and malformed templates', () => {
            const template = makeTemplate();
            template.overlays[0].displaySymbol = '<img src=x>';
            expect(ChartSecurity.isValidTemplate(template)).to.eq(false);
            [null, [], {}, { indicators: [], overlays: {} }].forEach((value) => {
                expect(ChartSecurity.isValidTemplate(value)).to.eq(false);
            });
        });
    });

    describe('.removeInvalidTemplates()', () => {
        it('drops saved templates that fail validation', () => {
            const bad = makeTemplate(POC_PERIOD);
            bad.name  = 'bad';
            window.localStorage.setItem('webtrader-charts-templates', JSON.stringify([makeTemplate(), bad]));
            ChartSecurity.removeInvalidTemplates();
            const names = JSON.parse(window.localStorage.getItem('webtrader-charts-templates')).map(t => t.name);
            expect(names).to.deep.eq(['template']);
            window.localStorage.removeItem('webtrader-charts-templates');
        });
    });

    describe('.guardTemplates()', () => {
        const setup = () => {
            const applied = [];
            const checks  = [];
            const chartWindow = { apply_chart_options: (...args) => applied.push(args) };
            ChartSecurity.guardTemplates(chartWindow, is_valid => checks.push(is_valid));
            return { applied, chartWindow, checks };
        };

        it('applies a valid template', () => {
            const { applied, chartWindow, checks } = setup();
            const template = makeTemplate();
            chartWindow.apply_chart_options('dialog', template);
            expect(applied).to.deep.eq([['dialog', template]]);
            expect(checks).to.deep.eq([true]);
        });

        it('reports an invalid template and throws, so that the library does not go on to save it', () => {
            const { applied, chartWindow, checks } = setup();
            expect(() => chartWindow.apply_chart_options('dialog', makeTemplate(POC_PERIOD))).to.throw('Invalid chart template');
            expect(applied).to.deep.eq([]);
            expect(checks).to.deep.eq([false]);
        });
    });

    describe('.guardIndicators()', () => {
        it('only passes known indicators with markup-free options to the library', () => {
            const calls = [];
            function Series() {}
            Series.prototype.addIndicator = (id, options) => calls.push([id, options]);
            const Highcharts = { Series };

            ChartSecurity.guardIndicators(Highcharts);
            ChartSecurity.guardIndicators(Highcharts); // idempotent

            const series = new Series();
            series.addIndicator('rsi', { period: POC_PERIOD });
            series.addIndicator('notanindicator', { period: 14 });
            series.addIndicator('rsi', { period: 14 });
            expect(calls).to.deep.eq([['rsi', { period: 14 }]]);
        });
    });

    describe('.hardenHighcharts()', () => {
        it('strips href before Highcharts parses chart text', () => {
            let parsed;
            function SVGRenderer() {}
            SVGRenderer.prototype.buildText = (wrapper) => { parsed = wrapper.textStr; };
            const Highcharts = { SVGRenderer };

            ChartSecurity.hardenHighcharts(Highcharts);
            ChartSecurity.hardenHighcharts(Highcharts); // idempotent

            new SVGRenderer().buildText({ textStr: `RSI (${POC_PERIOD}, CLOSE)` });
            expect(parsed).to.eq('RSI (<a javascript:alert(1337)">14</a>, CLOSE)');
            new SVGRenderer().buildText({ textStr: 30 });
            expect(parsed).to.eq(30);
        });
    });
});
