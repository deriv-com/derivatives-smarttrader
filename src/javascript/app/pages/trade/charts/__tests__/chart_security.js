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
