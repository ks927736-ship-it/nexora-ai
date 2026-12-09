
/* =========================================================
   NEXORA AI — FUTURES INTELLIGENCE ENGINE V4
   BINANCE FUTURES REST + WEBSOCKET
   MULTI ASSET | MULTI TIMEFRAME
   LIVE CANDLES | PAN | ZOOM | FUTURE SPACE
   AUTO SYNC | RECONNECT | BACKGROUND RECOVERY
   ========================================================= */

"use strict";

// ================= CONFIGURAÇÃO =================

const CONFIG = {
    api: "https://fapi.binance.com",
    ws: "wss://fstream.binance.com/stream?streams=",

    limit: 150,
    visibleCandles: 90,
    futureSlots: 10,

    refresh: 30000,
    syncInterval: 60000,

    reconnectDelay: 3000,
    maxReconnectDelay: 30000,
    watchdogInterval: 15000,
    staleSocketLimit: 90000,

    assets: [
        { symbol: "BTCUSDT", name: "BTC/USDT" },
        { symbol: "ETHUSDT", name: "ETH/USDT" },
        { symbol: "SOLUSDT", name: "SOL/USDT" },
        { symbol: "XRPUSDT", name: "XRP/USDT" },
        { symbol: "BNBUSDT", name: "BNB/USDT" }
    ],

    periods: {
        "5M": "5m",
        "15M": "15m",
        "1H": "1h",
        "1D": "1d"
    }
};

// ================= ESTADO =================

let currentAsset = "BTCUSDT";
let currentPeriod = "5M";

let marketData = {};
let marketMetrics = {};

let chart = null;
let socket = null;

let reconnectTimer = null;
let metricsTimer = null;
let clockTimer = null;
let syncTimer = null;
let watchdogTimer = null;

let requestVersion = 0;
let socketGeneration = 0;
let reconnectAttempts = 0;

let initialized = false;
let recovering = false;

let lastSocketMessageAt = 0;
let chartUserPanned = false;
let chartEventsInstalled = false;

// ================= AUXILIARES =================

const $ = id => document.getElementById(id);

function getAsset() {
    return CONFIG.assets.find(a => a.symbol === currentAsset);
}

function getCandles(period = currentPeriod) {
    return marketData[currentAsset]?.[period] || [];
}

function setText(id, value) {
    const el = $(id);
    if (el) el.textContent = value;
}

function money(value) {
    if (!Number.isFinite(value)) return "--";

    return value.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

function compact(value) {
    if (!Number.isFinite(value)) return "--";

    return value.toLocaleString("en-US", {
        notation: "compact",
        maximumFractionDigits: 3
    });
}

function percent(value) {
    if (!Number.isFinite(value)) return "--";
    return (value * 100).toFixed(4) + "%";
}

function clock() {
    setText("clock", new Date().toLocaleTimeString("pt-BR"));
}

// ================= STATUS =================

function setStatus(message, color = "#38bdf8") {
    const el = document.querySelector(".market-status .status");
    const dot = document.querySelector(".market-status .dot");

    if (el) el.textContent = message;

    if (dot) {
        dot.style.background = color;
        dot.style.boxShadow = `0 0 10px ${color}`;
    }
}

// ================= SELETOR DE ATIVOS =================

function createAssetSelector() {
    const container = $("assetSelector");
    if (!container) return;

    container.innerHTML = "";

    CONFIG.assets.forEach(asset => {
        const button = document.createElement("button");

        button.textContent = asset.name;
        button.dataset.symbol = asset.symbol;

        button.addEventListener("click", () => {
            selectAsset(asset.symbol);
        });

        container.appendChild(button);
    });

    updateAssetButtons();
}

function updateAssetButtons() {
    document.querySelectorAll("#assetSelector button")
        .forEach(button => {
            const active = button.dataset.symbol === currentAsset;

            button.classList.toggle("active", active);
            button.style.background = active ? "#2563eb" : "";
            button.style.color = active ? "#ffffff" : "";
        });
}

// ================= PERÍODOS =================

function setupPeriods() {
    document.querySelectorAll("[data-period]")
        .forEach(button => {
            if (button.dataset.nexoraBound === "true") return;

            button.dataset.nexoraBound = "true";

            button.addEventListener("click", () => {
                selectPeriod(button.dataset.period);
            });
        });
}

function updatePeriodButtons() {
    document.querySelectorAll("[data-period]")
        .forEach(button => {
            button.classList.toggle(
                "active",
                button.dataset.period === currentPeriod
            );
        });
}

function selectPeriod(period) {
    if (!CONFIG.periods[period]) return;

    currentPeriod = period;
    chartUserPanned = false;

    updatePeriodButtons();
    renderAll();
}

// ================= API BINANCE =================

async function api(path) {
    const response = await fetch(CONFIG.api + path, {
        cache: "no-store"
    });

    if (!response.ok) {
        throw new Error(`Binance HTTP ${response.status}`);
    }

    return response.json();
}

// ================= CARREGAR CANDLES =================

async function loadCandles(
    period,
    version = requestVersion,
    symbol = currentAsset
) {
    const interval = CONFIG.periods[period];

    const data = await api(
        `/fapi/v1/klines?symbol=${symbol}` +
        `&interval=${interval}&limit=${CONFIG.limit}`
    );

    if (version !== requestVersion || symbol !== currentAsset) {
        return;
    }

    marketData[symbol] ??= {};

    const incoming = data.map(k => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
        closeTime: Number(k[6]),
        closed: Date.now() >= Number(k[6])
    }));

    const existing = marketData[symbol][period] || [];

    // REST fornece o histórico.
    // WebSocket existente tem prioridade para o candle em andamento.
    const merged = new Map();

    incoming.forEach(c => merged.set(c.time, c));
    existing.forEach(c => merged.set(c.time, c));

    marketData[symbol][period] = Array.from(merged.values())
        .sort((a, b) => a.time - b.time)
        .slice(-CONFIG.limit);
}

// ================= INDICADORES =================

function calculateEMA(values, period) {
    if (!values.length) return [];

    const multiplier = 2 / (period + 1);
    let previous = values[0];

    return values.map((value, index) => {
        previous = index === 0
            ? value
            : value * multiplier + previous * (1 - multiplier);

        return previous;
    });
}

function calculateRSI(values, period = 14) {
    if (values.length <= period) return 50;

    let gains = 0;
    let losses = 0;

    for (let i = values.length - period; i < values.length; i++) {
        const change = values[i] - values[i - 1];

        if (change > 0) gains += change;
        else losses += Math.abs(change);
    }

    if (losses === 0) return 100;
    if (gains === 0) return 0;

    const rs = gains / losses;

    return 100 - 100 / (1 + rs);
}

function calculateBollinger(values, period = 20) {
    if (values.length < period) return null;

    const sample = values.slice(-period);

    const avg = sample.reduce((a, b) => a + b, 0) / period;

    const variance = sample.reduce(
        (sum, value) => sum + Math.pow(value - avg, 2),
        0
    ) / period;

    const deviation = Math.sqrt(variance);

    return {
        middle: avg,
        upper: avg + deviation * 2,
        lower: avg - deviation * 2
    };
}

// ================= ANÁLISE TÉCNICA =================

function analyze(data) {
    if (!data || data.length < 30) return null;

    const closes = data.map(c => c.close);
    const volumes = data.map(c => c.volume);

    const ema9 = calculateEMA(closes, 9);
    const ema20 = calculateEMA(closes, 20);
    const ema50 = calculateEMA(closes, 50);
    const ema72 = calculateEMA(closes, 72);

    const rsi = calculateRSI(closes);
    const bb = calculateBollinger(closes);

    let score = 50;
    const last = data.length - 1;

    if (ema9[last] > ema20[last]) score += 12;
    else score -= 12;

    if (ema20[last] > ema50[last]) score += 12;
    else score -= 12;

    if (ema50[last] > ema72[last]) score += 8;
    else score -= 8;

    if (closes[last] > ema20[last]) score += 8;
    else score -= 8;

    if (rsi > 50 && rsi < 70) score += 5;
    else if (rsi < 50 && rsi > 30) score -= 5;

    const avgVolume = volumes.slice(-20)
        .reduce((a, b) => a + b, 0) / 20;

    if (data[last].volume > avgVolume) {
        score += data[last].close > data[last].open ? 5 : -5;
    }

    score = Math.max(0, Math.min(100, score));

    let direction = "LATERAL";

    if (score >= 60) direction = "ALTA";
    if (score <= 40) direction = "BAIXA";

    const buy = [];
    const sell = [];

    for (let i = 1; i < data.length; i++) {
        buy.push(
            ema9[i] > ema20[i] &&
            ema9[i - 1] <= ema20[i - 1]
        );

        sell.push(
            ema9[i] < ema20[i] &&
            ema9[i - 1] >= ema20[i - 1]
        );
    }

    return {
        ema9,
        ema20,
        ema50,
        ema72,
        rsi,
        bb,
        score,
        direction,
        buy,
        sell
    };
}

// ================= PLUGIN DE CANDLES =================

const nexoraCandlePlugin = {
    id: "nexoraCandles",

    beforeDatasetsDraw(chartInstance) {
        const data = chartInstance.$nexoraCandles;

        if (!data?.length) return;

        const ctx = chartInstance.ctx;
        const x = chartInstance.scales.x;
        const y = chartInstance.scales.y;

        if (!x || !y) return;

        const area = chartInstance.chartArea;

        ctx.save();
        ctx.beginPath();
        ctx.rect(
            area.left,
            area.top,
            area.right - area.left,
            area.bottom - area.top
        );
        ctx.clip();

        const step = data.length > 1
            ? Math.abs(x.getPixelForValue(1) - x.getPixelForValue(0))
            : 10;

        const width = Math.max(2, Math.min(14, step * 0.62));

        data.forEach((candle, index) => {
            const px = x.getPixelForValue(index);

            if (px < area.left - width || px > area.right + width) {
                return;
            }

            const high = y.getPixelForValue(candle.high);
            const low = y.getPixelForValue(candle.low);
            const open = y.getPixelForValue(candle.open);
            const close = y.getPixelForValue(candle.close);

            const bullish = candle.close >= candle.open;
            const color = bullish ? "#22c55e" : "#ef4444";

            ctx.strokeStyle = color;
            ctx.lineWidth = 1.4;

            ctx.beginPath();
            ctx.moveTo(px, high);
            ctx.lineTo(px, low);
            ctx.stroke();

            ctx.fillStyle = color;

            const top = Math.min(open, close);
            const height = Math.max(1.5, Math.abs(close - open));

            ctx.fillRect(
                px - width / 2,
                top,
                width,
                height
            );
        });

        ctx.restore();
    }
};

// ================= PREPARAR DADOS DO GRÁFICO =================

function prepareChartData(data, result) {
    const future = CONFIG.futureSlots;

    const labels = data.map(c =>
        new Date(c.time).toLocaleString("pt-BR", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit"
        })
    );

    for (let i = 1; i <= future; i++) {
        labels.push("+" + i);
    }

    const closes = [
        ...data.map(c => c.close),
        ...Array(future).fill(null)
    ];

    const ema9 = [
        ...result.ema9,
        ...Array(future).fill(null)
    ];

    const ema20 = [
        ...result.ema20,
        ...Array(future).fill(null)
    ];

    const ema50 = [
        ...result.ema50,
        ...Array(future).fill(null)
    ];

    const ema72 = [
        ...result.ema72,
        ...Array(future).fill(null)
    ];

    const buyPoints = data.map((c, i) =>
        i > 0 && result.buy[i - 1] ? c.low * 0.998 : null
    );

    const sellPoints = data.map((c, i) =>
        i > 0 && result.sell[i - 1] ? c.high * 1.002 : null
    );

    const buy = [
        ...buyPoints,
        ...Array(future).fill(null)
    ];

    const sell = [
        ...sellPoints,
        ...Array(future).fill(null)
    ];

    // Projeção visual matemática simples, não previsão validada.
    const slope = result.ema20.length >= 6
        ? (result.ema20.at(-1) - result.ema20.at(-6)) / 5
        : 0;

    const projection = [
        ...Array(data.length - 1).fill(null),
        data.at(-1).close,
        data.at(-1).close + slope,
        data.at(-1).close + slope * 2,
        data.at(-1).close + slope * 3,
        ...Array(Math.max(0, future - 3)).fill(null)
    ];

    return {
        labels,
        closes,
        ema9,
        ema20,
        ema50,
        ema72,
        buy,
        sell,
        projection
    };
}

// ================= CONFIGURAR INTERAÇÕES =================

function installChartInteractions(canvas) {
    if (canvas.dataset.nexoraInteractions === "true") return;

    canvas.dataset.nexoraInteractions = "true";

    let dragging = false;
    let startX = 0;
    let startMin = 0;
    let startMax = 0;

    canvas.style.cursor = "grab";
    canvas.style.touchAction = "none";

    canvas.addEventListener("pointerdown", event => {
        if (!chart || event.button !== 0) return;

        const scale = chart.scales.x;

        startMin = Number(scale.min);
        startMax = Number(scale.max);

        if (!Number.isFinite(startMin) || !Number.isFinite(startMax)) {
            return;
        }

        dragging = true;
        startX = event.clientX;

        canvas.style.cursor = "grabbing";

        try {
            canvas.setPointerCapture(event.pointerId);
        } catch (_) {}
    });

    canvas.addEventListener("pointermove", event => {
        if (!dragging || !chart) return;

        const area = chart.chartArea;
        const range = startMax - startMin;

        if (!area || area.width <= 0 || range <= 0) return;

        const dx = event.clientX - startX;
        const shift = -(dx / area.width) * range;

        const maxIndex = chart.data.labels.length - 1;

        let min = startMin + shift;
        let max = startMax + shift;

        if (min < 0) {
            max -= min;
            min = 0;
        }

        if (max > maxIndex) {
            min -= max - maxIndex;
            max = maxIndex;
        }

        min = Math.max(0, min);

        chart.options.scales.x.min = min;
        chart.options.scales.x.max = max;

        chartUserPanned = true;

        chart.update("none");
    });

    function stopDragging() {
        dragging = false;
        canvas.style.cursor = "grab";
    }

    canvas.addEventListener("pointerup", stopDragging);
    canvas.addEventListener("pointercancel", stopDragging);
    canvas.addEventListener("lostpointercapture", stopDragging);

    // Zoom com a rodinha do mouse.
    canvas.addEventListener("wheel", event => {
        if (!chart) return;

        event.preventDefault();

        const scale = chart.scales.x;
        const area = chart.chartArea;

        if (!area || area.width <= 0) return;

        const rect = canvas.getBoundingClientRect();
        const mouseX = event.clientX - rect.left;

        const anchor = scale.getValueForPixel(mouseX);

        const oldMin = Number(scale.min);
        const oldMax = Number(scale.max);

        if (!Number.isFinite(oldMin) || !Number.isFinite(oldMax)) {
            return;
        }

        const factor = event.deltaY < 0 ? 0.85 : 1.18;
        const newMin = anchor - (anchor - oldMin) * factor;
        const newMax = anchor + (oldMax - anchor) * factor;

        const maxIndex = chart.data.labels.length - 1;

        const minRange = 12;
        const maxRange = Math.max(minRange, maxIndex);

        let min = newMin;
        let max = newMax;

        if (max - min < minRange) {
            const middle = (min + max) / 2;
            min = middle - minRange / 2;
            max = middle + minRange / 2;
        }

        if (max - min > maxRange) {
            min = Math.max(0, maxIndex - CONFIG.visibleCandles);
            max = maxIndex;
        }

        if (min < 0) {
            max -= min;
            min = 0;
        }

        if (max > maxIndex) {
            min -= max - maxIndex;
            max = maxIndex;
        }

        chart.options.scales.x.min = Math.max(0, min);
        chart.options.scales.x.max = Math.min(maxIndex, max);

        chartUserPanned = true;

        chart.update("none");
    }, { passive: false });

    // Duplo clique retorna ao acompanhamento do candle mais recente.
    canvas.addEventListener("dblclick", () => {
        chartUserPanned = false;
        resetChartView();
    });
}

function resetChartView() {
    if (!chart) return;

    const count = chart.$nexoraCandles?.length || 0;
    const maxIndex = chart.data.labels.length - 1;

    chart.options.scales.x.min = Math.max(
        0,
        count - CONFIG.visibleCandles
    );

    chart.options.scales.x.max = maxIndex;

    chart.update("none");
}

// ================= ATUALIZAR GRÁFICO =================

function renderChart() {
    const canvas = $("marketChart");
    const data = getCandles();

    if (!canvas || !window.Chart || data.length < 2) return;

    const result = analyze(data);
    if (!result) return;

    const prepared = prepareChartData(data, result);

    const maxPrice = Math.max(...data.map(c => c.high));
    const minPrice = Math.min(...data.map(c => c.low));

    const padding = (maxPrice - minPrice) * 0.08 || maxPrice * 0.01;

    const datasets = [
        {
            label: "Preço",
            data: prepared.closes,
            borderColor: "transparent",
            pointRadius: 0,
            showLine: false
        },
        {
            label: "EMA 9",
            data: prepared.ema9,
            borderColor: "#facc15",
            borderWidth: 1,
            pointRadius: 0,
            tension: 0
        },
        {
            label: "EMA 20",
            data: prepared.ema20,
            borderColor: "#a78bfa",
            borderWidth: 1.5,
            pointRadius: 0,
            tension: 0
        },
        {
            label: "EMA 50",
            data: prepared.ema50,
            borderColor: "#fb923c",
            borderWidth: 1,
            pointRadius: 0
        },
        {
            label: "EMA 72",
            data: prepared.ema72,
            borderColor: "#64748b",
            borderWidth: 1,
            pointRadius: 0
        },
        {
            label: "ALTA",
            data: prepared.buy,
            showLine: false,
            pointStyle: "triangle",
            pointRadius: 7,
            backgroundColor: "#22c55e"
        },
        {
            label: "BAIXA",
            data: prepared.sell,
            showLine: false,
            pointStyle: "triangle",
            pointRotation: 180,
            pointRadius: 7,
            backgroundColor: "#ef4444"
        },
        {
            label: "Projeção matemática",
            data: prepared.projection,
            borderColor: "#22d3ee",
            borderDash: [5, 5],
            borderWidth: 2,
            pointRadius: 2,
            spanGaps: false,
            tension: 0
        }
    ];

    if (!Chart.registry.plugins.get("nexoraCandles")) {
        Chart.register(nexoraCandlePlugin);
    }

    if (!chart) {
        chart = new Chart(canvas, {
            type: "line",

            data: {
                labels: prepared.labels,
                datasets
            },

            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: false,

                interaction: {
                    intersect: false,
                    mode: "index"
                },

                plugins: {
                    legend: {
                        labels: {
                            color: "#cbd5e1",
                            usePointStyle: true
                        }
                    },

                    tooltip: {
                        callbacks: {
                            label(context) {
                                return context.dataset.label + ": " +
                                    money(context.parsed.y);
                            }
                        }
                    }
                },

                scales: {
                    x: {
                        type: "category",
                        min: Math.max(0, data.length - CONFIG.visibleCandles),
                        max: prepared.labels.length - 1,

                        ticks: {
                            color: "#94a3b8",
                            maxTicksLimit: 9,
                            autoSkip: true
                        },

                        grid: {
                            color: "rgba(148,163,184,.07)"
                        }
                    },

                    y: {
                        position: "right",
                        min: minPrice - padding,
                        max: maxPrice + padding,

                        ticks: {
                            color: "#94a3b8",
                            callback: value => money(value)
                        },

                        grid: {
                            color: "rgba(148,163,184,.08)"
                        }
                    }
                }
            }
        });

        installChartInteractions(canvas);

    } else {
        const oldMin = Number(chart.options.scales.x.min);
        const oldMax = Number(chart.options.scales.x.max);

        chart.data.labels = prepared.labels;
        chart.data.datasets = datasets;

        chart.options.scales.y.min = minPrice - padding;
        chart.options.scales.y.max = maxPrice + padding;

        if (!chartUserPanned || !Number.isFinite(oldMin) || !Number.isFinite(oldMax)) {
            chart.options.scales.x.min = Math.max(
                0,
                data.length - CONFIG.visibleCandles
            );

            chart.options.scales.x.max = prepared.labels.length - 1;
        } else {
            // Preserva a posição escolhida pelo usuário.
            const oldRange = oldMax - oldMin;

            chart.options.scales.x.min = Math.max(0, oldMin);
            chart.options.scales.x.max = Math.min(
                prepared.labels.length - 1,
                oldMin + oldRange
            );
        }
    }

    chart.$nexoraCandles = data;

    chart.update("none");
}

// ================= INDICADORES NA TELA =================

function updateIndicators() {
    const data = getCandles();
    const result = analyze(data);

    if (!result) return;

    const last = data.length - 1;

    setText("rsiValue", result.rsi.toFixed(2));
    setText("ma9", money(result.ema9[last]));
    setText("ma20", money(result.ema20[last]));
    setText("ma50", money(result.ema50[last]));
    setText("ma72", money(result.ema72[last]));

    setText(
        "bollingerValue",
        result.bb
            ? `${money(result.bb.lower)} / ${money(result.bb.upper)}`
            : "--"
    );
}

// ================= TENDÊNCIAS =================

function updateTrends() {
    Object.keys(CONFIG.periods).forEach(period => {
        const result = analyze(getCandles(period));

        if (!result) return;

        const arrow =
            result.direction === "ALTA" ? "↑" :
            result.direction === "BAIXA" ? "↓" : "↔";

        const el = $(`trend-${period}`);
        const label = $(`label-${period}`);

        if (el) {
            el.textContent = arrow;

            el.style.color =
                result.direction === "ALTA" ? "#22c55e" :
                result.direction === "BAIXA" ? "#ef4444" :
                "#f59e0b";
        }

        if (label) {
            label.textContent =
                `${result.direction} · Score ${result.score}/100`;
        }
    });
}

// ================= HISTÓRICO =================

function updateHistory() {
    const body = $("historyBody");
    if (!body) return;

    const data = getCandles();
    if (!data.length) return;

    body.innerHTML = "";

    data.slice(-20).reverse().forEach(c => {
        const row = document.createElement("tr");

        const values = [
            new Date(c.time).toLocaleString("pt-BR"),
            money(c.open),
            money(c.high),
            money(c.low),
            money(c.close),
            compact(c.volume),
            c.close >= c.open ? "ALTA" : "BAIXA"
        ];

        values.forEach((value, index) => {
            const cell = document.createElement("td");
            cell.textContent = value;

            if (index === 6) {
                cell.style.color =
                    c.close >= c.open ? "#22c55e" : "#ef4444";
            }

            row.appendChild(cell);
        });

        body.appendChild(row);
    });
}

// ================= ANÁLISE =================

function updateAnalysis() {
    const el = $("analysisContent");
    if (!el) return;

    const data = getCandles();
    const result = analyze(data);

    if (!result) return;

    const last = data.at(-1);
    const metrics = marketMetrics[currentAsset] || {};

    let volumeText = "Volume ainda não disponível.";

    if (data.length >= 20) {
        const avg = data.slice(-20)
            .reduce((sum, c) => sum + c.volume, 0) / 20;

        volumeText = last.volume > avg
            ? "Volume acima da média recente."
            : "Volume abaixo da média recente.";
    }

    const directionColor =
        result.direction === "ALTA" ? "#22c55e" :
        result.direction === "BAIXA" ? "#ef4444" :
        "#f59e0b";

    el.innerHTML = `
        <div style="margin:15px 0">
            <h3 style="color:${directionColor}">
                ${result.direction}
            </h3>

            <h2>Score técnico: ${result.score}/100</h2>

            <p>Ativo: ${getAsset().name}</p>
            <p>Período: ${currentPeriod}</p>
            <p>RSI: ${result.rsi.toFixed(2)}</p>
            <p>${volumeText}</p>
            <p>Funding: ${percent(metrics.funding)}</p>
            <p>Open Interest: ${compact(metrics.oi)}</p>
        </div>

        <p>
            O score representa condições técnicas observadas
            no histórico recente. Não é uma probabilidade
            estatística validada de alta ou baixa.
        </p>
    `;
}

// ================= RENDER GERAL =================

function renderAll() {
    const asset = getAsset();
    if (!asset) return;

    setText("assetName", asset.name);

    const badge = document.querySelector(".chart-badge");

    if (badge) {
        badge.textContent = `${currentAsset} PERPETUAL`;
    }

    renderChart();
    updateIndicators();
    updateTrends();
    updateHistory();
    updateAnalysis();
    updatePeriodButtons();
}

// ================= MÉTRICAS FUTURES =================

async function loadMetrics() {
    const symbol = currentAsset;
    const version = requestVersion;

    const jobs = await Promise.allSettled([
        api(`/fapi/v1/ticker/24hr?symbol=${symbol}`),
        api(`/fapi/v1/openInterest?symbol=${symbol}`),
        api(`/fapi/v1/premiumIndex?symbol=${symbol}`),
        api(`/futures/data/globalLongShortAccountRatio?symbol=${symbol}&period=5m&limit=1`)
    ]);

    if (version !== requestVersion || symbol !== currentAsset) return;

    const ticker = jobs[0].status === "fulfilled" ? jobs[0].value : null;
    const oi = jobs[1].status === "fulfilled" ? jobs[1].value : null;
    const funding = jobs[2].status === "fulfilled" ? jobs[2].value : null;
    const ratio = jobs[3].status === "fulfilled" ? jobs[3].value : null;

    const previous = marketMetrics[symbol] || {};

    marketMetrics[symbol] = {
        ...previous,

        price: ticker ? Number(ticker.lastPrice) : previous.price,
        change: ticker ? Number(ticker.priceChangePercent) : previous.change,
        volume: ticker ? Number(ticker.quoteVolume) : previous.volume,

        oi: oi ? Number(oi.openInterest) : previous.oi,

        funding: funding
            ? Number(funding.lastFundingRate)
            : previous.funding,

        longShort: ratio?.length
            ? Number(ratio[0].longShortRatio)
            : previous.longShort,

        longAccount: ratio?.length
            ? Number(ratio[0].longAccount)
            : previous.longAccount,

        shortAccount: ratio?.length
            ? Number(ratio[0].shortAccount)
            : previous.shortAccount
    };

    renderMetrics();
}

// ================= MOSTRAR MÉTRICAS =================

function renderMetrics() {
    const m = marketMetrics[currentAsset] || {};

    setText("currentPrice", money(m.price));
    setText("volume24h", compact(m.volume));
    setText("openInterest", compact(m.oi));
    setText("fundingRate", percent(m.funding));

    setText("interestDetail", compact(m.oi));
    setText("fundingDetail", percent(m.funding));

    setText(
        "longShortRatio",
        Number.isFinite(m.longShort)
            ? m.longShort.toFixed(3)
            : "--"
    );

    setText("contractVolume", compact(m.volume));

    setText(
        "futuresUpdate",
        new Date().toLocaleTimeString("pt-BR")
    );

    const change = $("priceChange");

    if (change && Number.isFinite(m.change)) {
        change.textContent =
            `${m.change >= 0 ? "+" : ""}${m.change.toFixed(2)}% em 24h`;

        change.style.color =
            m.change >= 0 ? "#22c55e" : "#ef4444";
    }

    updateAnalysis();
}

// ================= SOCKET =================

function closeSocket() {
    socketGeneration++;

    if (socket) {
        const oldSocket = socket;

        oldSocket.onclose = null;
        oldSocket.onopen = null;
        oldSocket.onmessage = null;
        oldSocket.onerror = null;

        if (
            oldSocket.readyState === WebSocket.OPEN ||
            oldSocket.readyState === WebSocket.CONNECTING
        ) {
            oldSocket.close();
        }

        socket = null;
    }

    clearTimeout(reconnectTimer);
    reconnectTimer = null;
}

// ================= RECONEXÃO =================

function scheduleReconnect() {
    if (document.hidden || reconnectTimer) return;

    const delay = Math.min(
        CONFIG.reconnectDelay * Math.pow(2, reconnectAttempts),
        CONFIG.maxReconnectDelay
    );

    reconnectAttempts++;

    setStatus("RECONECTANDO BINANCE...", "#f59e0b");

    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        recoverConnection();
    }, delay);
}

// ================= WEBSOCKET =================

function connectSocket() {
    if (document.hidden) return;

    if (
        socket &&
        (
            socket.readyState === WebSocket.OPEN ||
            socket.readyState === WebSocket.CONNECTING
        )
    ) {
        return;
    }

    clearTimeout(reconnectTimer);
    reconnectTimer = null;

    const generation = ++socketGeneration;
    const symbol = currentAsset;

    const streams = Object.values(CONFIG.periods)
        .map(interval =>
            `${symbol.toLowerCase()}@kline_${interval}`
        );

    let newSocket;

    try {
        newSocket = new WebSocket(
            CONFIG.ws + streams.join("/")
        );
    } catch (error) {
        console.error("Erro criando WebSocket:", error);
        scheduleReconnect();
        return;
    }

    socket = newSocket;

    setStatus("CONECTANDO BINANCE FUTURES...", "#f59e0b");

    newSocket.onopen = () => {
        if (generation !== socketGeneration) return;

        reconnectAttempts = 0;
        lastSocketMessageAt = Date.now();

        setStatus("BINANCE FUTURES CONECTADA", "#22c55e");

        console.log("NEXORA: WebSocket conectado:", symbol);
    };

    newSocket.onmessage = event => {
        if (generation !== socketGeneration) return;
        if (symbol !== currentAsset) return;

        lastSocketMessageAt = Date.now();

        try {
            const packet = JSON.parse(event.data);
            const k = packet.data?.k;

            if (!k) return;

            const period = Object.keys(CONFIG.periods).find(
                p => CONFIG.periods[p] === k.i
            );

            if (!period) return;

            const candle = {
                time: Number(k.t),
                open: Number(k.o),
                high: Number(k.h),
                low: Number(k.l),
                close: Number(k.c),
                volume: Number(k.v),
                closeTime: Number(k.T),
                closed: Boolean(k.x)
            };

            marketData[symbol] ??= {};
            marketData[symbol][period] ??= [];

            const list = marketData[symbol][period];

            const existingIndex = list.findIndex(
                c => c.time === candle.time
            );

            if (existingIndex !== -1) {
                list[existingIndex] = candle;
            } else if (
                !list.length ||
                candle.time > list[list.length - 1].time
            ) {
                list.push(candle);

                if (list.length > CONFIG.limit) {
                    list.shift();
                }
            }

            if (period === currentPeriod) {
                renderAll();
            } else {
                updateTrends();
            }

        } catch (error) {
            console.error("Erro processando candle:", error);
        }
    };

    newSocket.onerror = error => {
        if (generation !== socketGeneration) return;
        console.error("WebSocket:", error);
    };

    newSocket.onclose = () => {
        if (generation !== socketGeneration) return;

        if (socket === newSocket) {
            socket = null;
        }

        if (!document.hidden) {
            scheduleReconnect();
        }
    };
}

// ================= WATCHDOG DO SOCKET =================

function startSocketWatchdog() {
    clearInterval(watchdogTimer);

    watchdogTimer = setInterval(() => {
        if (document.hidden) return;

        if (!socket || socket.readyState !== WebSocket.OPEN) {
            return;
        }

        const elapsed = Date.now() - lastSocketMessageAt;

        if (lastSocketMessageAt && elapsed > CONFIG.staleSocketLimit) {
            console.warn("NEXORA: WebSocket sem mensagens recentes.");

            closeSocket();
            recoverConnection();
        }
    }, CONFIG.watchdogInterval);
}

// ================= RECUPERAÇÃO =================

async function recoverConnection() {
    if (recovering || document.hidden) return;

    recovering = true;

    const symbol = currentAsset;
    const version = requestVersion;

    setStatus("SINCRONIZANDO MERCADO...", "#f59e0b");

    try {
        const results = await Promise.allSettled(
            Object.keys(CONFIG.periods).map(period =>
                loadCandles(period, version, symbol)
            )
        );

        if (version !== requestVersion || symbol !== currentAsset) {
            return;
        }

        const successful = results.some(
            result => result.status === "fulfilled"
        );

        if (successful) {
            renderAll();
            await loadMetrics();
        }

    } catch (error) {
        console.error("Erro recuperando dados:", error);
    } finally {
        recovering = false;
    }

    if (!document.hidden && symbol === currentAsset) {
        connectSocket();
    }
}

// ================= SINCRONIZAÇÃO =================

async function syncCandles() {
    if (document.hidden || recovering) return;

    const symbol = currentAsset;
    const version = requestVersion;

    const results = await Promise.allSettled(
        Object.keys(CONFIG.periods).map(period =>
            loadCandles(period, version, symbol)
        )
    );

    if (version !== requestVersion || symbol !== currentAsset) return;

    if (results.some(r => r.status === "fulfilled")) {
        renderAll();
    }
}

// ================= VISIBILIDADE DA ABA =================

function setupVisibilityRecovery() {
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
            console.log("NEXORA: aba em segundo plano.");
            return;
        }

        console.log("NEXORA: aba restaurada.");

        closeSocket();
        recoverConnection();
    });

    window.addEventListener("online", () => {
        console.log("NEXORA: internet restaurada.");

        closeSocket();
        recoverConnection();
    });

    window.addEventListener("pageshow", () => {
        if (!document.hidden) {
            recoverConnection();
        }
    });

    window.addEventListener("pagehide", () => {
        closeSocket();
    });

    window.addEventListener("beforeunload", () => {
        closeSocket();
    });
}

// ================= TROCAR ATIVO =================

async function selectAsset(symbol) {
    if (!CONFIG.assets.some(a => a.symbol === symbol)) return;
    if (symbol === currentAsset) return;

    requestVersion++;

    const version = requestVersion;

    closeSocket();

    currentAsset = symbol;
    marketData[currentAsset] = {};

    chartUserPanned = false;

    updateAssetButtons();

    setText("assetName", getAsset().name);

    setStatus("CARREGANDO " + getAsset().name, "#f59e0b");

    const results = await Promise.allSettled(
        Object.keys(CONFIG.periods).map(period =>
            loadCandles(period, version, symbol)
        )
    );

    if (version !== requestVersion || symbol !== currentAsset) return;

    const successful = results.filter(
        r => r.status === "fulfilled"
    ).length;

    if (successful > 0) {
        renderAll();

        await loadMetrics();

        if (!document.hidden) {
            connectSocket();
        }
    } else {
        setStatus("ERRO AO CARREGAR ATIVO", "#ef4444");
    }
}

// ================= INICIALIZAÇÃO =================

async function initializeNexora() {
    if (initialized) return;

    initialized = true;

    if (!window.Chart) {
        setStatus("CHART.JS NÃO ENCONTRADO", "#ef4444");
        initialized = false;
        return;
    }

    createAssetSelector();
    setupPeriods();
    setupVisibilityRecovery();

    clock();

    clearInterval(clockTimer);
    clockTimer = setInterval(clock, 1000);

    setStatus("CARREGANDO BINANCE FUTURES...", "#f59e0b");

    marketData[currentAsset] = {};

    const version = requestVersion;

    const results = await Promise.allSettled(
        Object.keys(CONFIG.periods).map(period =>
            loadCandles(period, version)
        )
    );

    if (version !== requestVersion) return;

    const successful = results.filter(
        r => r.status === "fulfilled"
    ).length;

    if (successful === 0) {
        setStatus("ERRO AO CARREGAR CANDLES", "#ef4444");
        initialized = false;
        scheduleReconnect();
        return;
    }

    renderAll();

    connectSocket();

    await loadMetrics();

    clearInterval(metricsTimer);

    metricsTimer = setInterval(() => {
        if (!document.hidden) {
            loadMetrics();
        }
    }, CONFIG.refresh);

    clearInterval(syncTimer);

    syncTimer = setInterval(() => {
        syncCandles();
    }, CONFIG.syncInterval);

    startSocketWatchdog();

    console.log("NEXORA AI V4 inicializada.");
}

// ================= EXECUÇÃO =================

if (document.readyState === "loading") {
    document.addEventListener(
        "DOMContentLoaded",
        initializeNexora,
        { once: true }
    );
} else {
    initializeNexora();
}
