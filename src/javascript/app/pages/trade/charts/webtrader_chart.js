const moment           = require('moment');
const { localize }     = require('@deriv-com/translations');
const ChartSecurity    = require('./chart_security');
const getAllSymbols    = require('../symbols').getAllSymbols;
const getElementById   = require('../../../../_common/common_functions').getElementById;
const getLanguage      = require('../../../../_common/language').get;
const State            = require('../../../../_common/storage').State;
const getPropertyValue = require('../../../../_common/utility').getPropertyValue;
const Config           = require('../../../../config');

const WebtraderChart = (() => {
    let chart,
        WebtraderCharts,
        is_initialized;

    const showChart = () => {
        if (State.get('is_chart_allowed')) {
            setChart();
        } else {
            cleanupChart();
            $('#trade_live_chart').hide();
            $('#chart-error').text(localize('Chart is not available for this underlying.')).show();
        }
    };

    const cleanupChart = () => {
        if (typeof getPropertyValue(chart, ['actions', 'destroy']) === 'function') {
            chart.actions.destroy();
        }
        chart = undefined;
    };

    const setChart = () => {
        const new_underlying = getElementById('underlying').value;
        if (
            (!chart || chart.data().instrumentCode !== new_underlying)
        ) {
            cleanupChart();
            initChart();
        }
        $('#chart-error').hide();
        $('#trade_live_chart').show();
    };

    const showTemplateError = (is_valid) => {
        $('#chart-error').text(is_valid ? '' : localize('This chart template is not valid.')).toggle(!is_valid);
    };

    const initChart = () => {
        if (!State.get('is_chart_allowed')) return;
        if (!is_initialized) {
            require.ensure(['highstock-release'], () => {
                require.ensure([], (require) => {
                    const Highcharts = require('highstock-release');
                    ChartSecurity.hardenHighcharts(Highcharts);
                    WebtraderCharts = require('@deriv-com/webtrader-charts');
                    ChartSecurity.guardIndicators(Highcharts);
                    ChartSecurity.guardTemplates(WebtraderCharts.chartWindow, showTemplateError);
                    WebtraderCharts.init({
                        server: Config.getChartSocketURL(),
                        appId : Config.getAppId(),
                    });
                    
                    // Override addNewChart to fix tooltip functionality
                    if (WebtraderCharts.chartWindow?.addNewChart) {
                        const original = WebtraderCharts.chartWindow.addNewChart;
                        WebtraderCharts.chartWindow.addNewChart = function(container, config, customOptions) {
                            customOptions.tooltip = {
                                ...customOptions.tooltip,
                                enabled   : true,
                                shared    : true,
                                crosshairs: true,
                                useHTML   : true,
                                formatter() {
                                    if (!this.points?.length) return false;
                                    
                                    const point = this.points[0];
                                    const symbolName = config.instrumentName || config.instrumentCode;
                                    const chart_time = moment.utc(this.x);
                                    const datePart = chart_time.format('ddd DD MMM');
                                    const timePart = chart_time.format('HH:mm:ss');
                                    const timeString = `${datePart} ${timePart}`;

                                    return `${timeString}<br/>${symbolName}: <strong>${point.y}</strong>`;
                                },
                            };
                            
                            return original.call(this, container, config, customOptions);
                        };
                    }
                    
                    is_initialized = true;
                    addChart();
                }, 'webtrader-charts');
            }, 'highstock');
        } else {
            addChart();
        }
    };

    const addChart = () => {
        ChartSecurity.removeInvalidTemplates();

        const $underlying      = $('#underlying');
        const $underlying_code = $underlying.val();
        const $underlying_name = getAllSymbols()[$underlying_code];

        const chart_config = {
            instrumentCode    : $underlying_code,
            instrumentName    : $underlying_name,
            showInstrumentName: true,
            timePeriod        : getChartSettings().time_frame,
            type              : getChartSettings().chart_type,
            lang              : getLanguage().toLowerCase(),
            showShare         : true,
        };

        // Combination of deriv-app + Highcharts default colours.
        const line_colours = ['var(--brand-secondary)', '#2f7ed8', '#0d233a', '#8bbc21', '#910000', '#1aadce','#492970', '#f28f43', '#77a1e5', '#c42525', '#a6c96a'];

        const custom_highcharts_opts = {
            webtrader: {
                currentPrice: {
                    stroke: 'var(--brand-red-coral)',
                },
            },
            colors   : line_colours,
            navigator: {
                maskFill: 'rgba(255, 255, 255, 0)',
                series  : {
                    // TODO: Dark theme -- fillOpacity cannot be applied to
                    // CSS vars and is dependent on this value.
                    color      : '#85acb0',
                    lineWidth  : 1,
                    fillOpacity: 0.1,
                },
                xAxis: {
                    labels: {
                        style: {
                            color: 'var(--text-prominent)',
                        },
                    },
                },
            },
            plotOptions: {
                candlestick: {
                    color    : '#f95454',
                    upColor  : '#4caf50',
                    lineWidth: 1,
                },
                ohlc: {
                    color  : '#f95454',
                    upColor: '#4caf50',
                },
            },
            xAxis: {
                color : 'var(--text-prominent)',
                labels: {
                    style: {
                        color: 'var(--text-prominent)',
                    },
                },
            },
            yAxis: [{
                labels: {
                    style: {
                        color: 'var(--text-prominent)',
                    },
                    // Fix for y-axis labels not appearing - provide fallback when symbol data unavailable
                    formatter() {
                        // Extract precision from the chart's data points to match tooltip formatting
                        if (this.chart && this.chart.series && this.chart.series[0] && this.chart.series[0].data) {
                            const samplePoint = this.chart.series[0].data.find(point => point && point.y !== null);
                            if (samplePoint) {
                                const sampleValue = samplePoint.y.toString();
                                const decimalPlaces = sampleValue.includes('.') ? sampleValue.split('.')[1].length : 0;
                                return this.value.toFixed(Math.min(decimalPlaces, 5)); // Cap at 5 decimals for readability
                            }
                        }
                        // Fallback to 2 decimal places if data analysis fails
                        return this.value.toFixed(2);
                    },
                },
                crosshair: {
                    enabled  : true,
                    snap     : false,
                    color    : '#2a3052',
                    dashStyle: 'LongDashDot',
                    label    : {
                        enabled        : true,
                        align          : 'left',
                        backgroundColor: '#2a3052',
                        padding        : 1,
                        borderRadius   : 0,
                        // Fix for crosshair hover label not appearing - provide fallback when symbol data unavailable
                        formatter(value) {
                            if (!value) return '';
                            
                            // Check for overlay mode
                            if (this.chart.get_overlay_count && this.chart.get_overlay_count() > 0) {
                                return `${value.toFixed(2)}%`;
                            }
                            
                            // Extract precision from the chart's data points to match tooltip formatting
                            if (this.chart && this.chart.series && this.chart.series[0] && this.chart.series[0].data) {
                                const samplePoint = this.chart.series[0].data.find(point => point && point.y !== null);
                                if (samplePoint) {
                                    const sampleValue = samplePoint.y.toString();
                                    const decimalPlaces = sampleValue.includes('.') ? sampleValue.split('.')[1].length : 0;
                                    return value.toFixed(Math.min(decimalPlaces, 5)); // Cap at 5 decimals for readability
                                }
                            }
                            // Fallback to 2 decimal places if data analysis fails
                            return value.toFixed(2);
                        },
                        style: {
                            color    : 'white',
                            fontSize : '10px',
                            textAlign: 'left',
                        },
                        x: 0,
                        y: 4,
                    },
                },
            }],
            tooltip: {
                borderWidth: 0,
                shadow     : false,
            },
        };

        chart = WebtraderCharts.chartWindow.addNewChart($('#webtrader_chart'), chart_config, custom_highcharts_opts);
    };

    const redrawChart = () => {
        if (typeof getPropertyValue(chart, ['actions', 'reflow']) === 'function') {
            chart.actions.reflow();
        }
    };

    const getChartSettings = () => ({ time_frame: '1t', chart_type: 'line' });

    return {
        showChart,
        cleanupChart,
        setChart,
        redrawChart,
    };
})();

module.exports = WebtraderChart;
