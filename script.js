
/* =====================================================
   NEXORA AI — BINANCE FUTURES ENGINE
   BTC/USDT PERPETUAL
   REST + WEBSOCKET + OPEN INTEREST + FUNDING + LONG/SHORT
   ===================================================== */

"use strict";

// ---------------- CONFIGURAÇÃO ----------------

const CONFIG = {
    symbol: "BTCUSDT",
    name: "BTC/USDT PERPETUAL",
    rest: "https://fapi.binance.com",
    ws: "wss://fstream.binance.com/stream?streams=",
    periods: {
        "5M": "5m",
        "15M": "15m",
        "1H": "1h",
        "1D": "1d"
    },
    candleLimit: 200,
    refreshMetrics: 30000
};

const $ = id => document.getElementById(id);

let candles = {};
let currentPeriod = "5M";
let chart = null;
let socket = null;
let reconnectTimer = null;
let metricTimer = null;
let metrics = {
    openInterest: null,
    funding: null,
    longShort: null
};

// ---------------- INTERFACE ----------------

function status(message, color = "#38bdf8") {
    let el = $("connectionStatus");

    if (!el) {
        el = document.createElement("div");
        el.id = "connectionStatus";
        el.style.cssText =
            "position:fixed;right:15px;top:12px;z-index:9999;" +
            "padding:7px 12px;border-radius:8px;" +
            "background:#111827;color:#38bdf8;font-size:12px;";
        document.body.appendChild(el);
    }

    el.textContent = message;
    el.style.color = color;
}

function createMetricsPanel() {
    if ($("futuresMetrics")) return;

    const panel = document.createElement("div");
    panel.id = "futuresMetrics";

    panel.style.cssText = `
        display:grid;
        grid-template-columns:repeat(auto-fit,minmax(145px,1fr));
        gap:12px;
        margin:15px 0;
        color:white;
    `;

    const items = [
        ["fPrice", "PREÇO BTC"],
        ["fOI", "OPEN INTEREST"],
        ["fFunding", "FUNDING RATE"],
        ["fLongShort", "LONG / SHORT"],
        ["fTrend", "TENDÊNCIA"],
        ["fScore", "SCORE TÉCNICO"]
    ];

    items.forEach(([id, title]) => {
        const card = document.createElement("div");
        card.style.cssText = `
            background:#111827;
            border:1px solid #263449;
            border-radius:10px;
            padding:14px;
            min-height:65px;
        `;

        card.innerHTML = `
            <div style="font-size:10px;color:#94a3b8;margin-bottom:9px">
                ${title}
            </div>
            <div id="${id}" style="font-size:17px;font-weight:bold">
                Aguardando...
            </div>
        `;

        panel.appendChild(card);
    });

    const canvas = $("marketChart");

    if (canvas) {
        const container = canvas.parentElement;
        container.parentElement.insertBefore(panel, container);
    } else {
        document.body.prepend(panel);
    }
}

function setMetric(id, value, color) {
    const el = $(id);
    if (!el) return;

    el.textContent = value;

    if (color) el.style.color = color;
}

// ---------------- INDICADORES ----------------

function ema(values, period) {
    if (!values.length) return [];

    const multiplier = 2 / (period + 1);
    const result = [];

    let previous = values[0];

    values.forEach((value, index) => {
        previous = index === 0
            ? value
            : value * multiplier + previous * (1 - multiplier);

        result.push(previous);
    });

    return result;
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

    const rs = gains / losses;

    return 100 - (100 / (1 + rs));
}

function bollinger(values, period = 20) {
    if (values.length < period) return null;

    const sample = values.slice(-period);
    const average = sample.reduce((a, b) => a + b, 0) / period;

    const variance = sample.reduce(
        (sum, value) => sum + Math.pow(value - average, 2),
        0
    ) / period;

    const deviation = Math.sqrt(variance);

    return {
        middle: average,
        upper: average + deviation * 2,
        lower: average - deviation * 2
    };
}

// ---------------- ANÁLISE TÉCNICA ----------------

function analyze(data) {
    if (!data || data.length < 30) {
        return {
            direction: "AGUARDANDO",
            score: 50,
            rsi: 50,
            buy: [],
            sell: []
        };
    }

    const closes = data.map(c => c.close);
    const volumes = data.map(c => c.volume);

    const fast = ema(closes, 9);
    const medium = ema(closes, 20);
    const slow = ema(closes, 50);

    const rsi = calculateRSI(closes);
    const bb = bollinger(closes);
    const last = data[data.length - 1];

    let score = 50;

    if (fast.at(-1) > medium.at(-1)) score += 12;
    else score -= 12;

    if (medium.at(-1) > slow.at(-1)) score += 12;
    else score -= 12;

    if (last.close > fast.at(-1)) score += 8;
    else score -= 8;

    if (rsi > 50 && rsi < 70) score += 8;
    else if (rsi < 50 && rsi > 30) score -= 8;

    const averageVolume =
        volumes.slice(-20).reduce((a, b) => a + b, 0) / 20;

    if (last.volume > averageVolume) {
        score += last.close > last.open ? 5 : -5;
    }

    if (bb) {
        if (last.close > bb.middle) score += 5;
        else score -= 5;
    }

    score = Math.max(0, Math.min(100, score));

    let direction = "LATERAL";

    if (score >= 60) direction = "ALTA";
    if (score <= 40) direction = "BAIXA";

    // Sinais técnicos retrospectivos:
    // Não representam garantia de entrada futura.

    const buy = [];
    const sell = [];

    for (let i = 2; i < data.length; i++) {
        const bullish =
            fast[i] > medium[i] &&
            fast[i - 1] <= medium[i - 1];

        const bearish =
            fast[i] < medium[i] &&
            fast[i - 1] >= medium[i - 1];

        buy.push(bullish ? closes[i] : null);
        sell.push(bearish ? closes[i] : null);
    }

    return {
        direction,
        score,
        rsi,
        fast,
        medium,
        slow,
        buy,
        sell,
        bb
    };
}

// ---------------- CARREGAR CANDLES FUTURES ----------------

async function loadCandles(period) {
    const interval = CONFIG.periods[period];

    const url =
        `${CONFIG.rest}/fapi/v1/klines` +
        `?symbol=${CONFIG.symbol}` +
        `&interval=${interval}` +
        `&limit=${CONFIG.candleLimit}`;

    const response = await fetch(url);

    if (!response.ok) {
        throw new Error(`Binance Futures HTTP ${response.status}`);
    }

    const raw = await response.json();

    candles[period] = raw.map(k => ({
        time: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
        closed: Date.now() >= Number(k[6])
    }));

    updateTrend(period);

    if (period === currentPeriod) {
        renderChart();
    }
}

// ---------------- OPEN INTEREST ----------------

async function loadOpenInterest() {
    const response = await fetch(
        `${CONFIG.rest}/fapi/v1/openInterest?symbol=${CONFIG.symbol}`
    );

    if (!response.ok) throw new Error("Open Interest indisponível");

    const data = await response.json();

    metrics.openInterest = Number(data.openInterest);

    setMetric(
        "fOI",
        metrics.openInterest.toLocaleString("en-US", {
            maximumFractionDigits: 3
        })
    );
}

// ---------------- FUNDING RATE ----------------

async function loadFunding() {
    const response = await fetch(
        `${CONFIG.rest}/fapi/v1/fundingRate?symbol=${CONFIG.symbol}&limit=1`
    );

    if (!response.ok) throw new Error("Funding indisponível");

    const data = await response.json();

    if (!data.length) return;

    metrics.funding = Number(data[0].fundingRate);

    setMetric(
        "fFunding",
        (metrics.funding * 100).toFixed(4) + "%",
        metrics.funding > 0 ? "#f59e0b" : "#38bdf8"
    );
}

// ---------------- LONG / SHORT RATIO ----------------

async function loadLongShort() {
    const response = await fetch(
        `${CONFIG.rest}/futures/data/globalLongShortAccountRatio` +
        `?symbol=${CONFIG.symbol}&period=5m&limit=1`
    );

    if (!response.ok) throw new Error("Long/Short indisponível");

    const data = await response.json();

    if (!data.length) return;

    metrics.longShort = {
        long: Number(data[0].longAccount),
        short: Number(data[0].shortAccount),
        ratio: Number(data[0].longShortRatio)
    };

    setMetric(
        "fLongShort",
        `${(metrics.longShort.long * 100).toFixed(1)}% / ` +
        `${(metrics.longShort.short * 100).toFixed(1)}%`
    );
}

// ---------------- ATUALIZAR MÉTRICAS ----------------

async function loadMetrics() {
    const jobs = [
        loadOpenInterest(),
        loadFunding(),
        loadLongShort()
    ];

    const results = await Promise.allSettled(jobs);

    results.forEach((result, index) => {
        if (result.status === "rejected") {
            console.warn("Métrica Futures indisponível:", result.reason);
        }
    });

    updateScoreDisplay();
}

function updateScoreDisplay() {
    const data = candles[currentPeriod];
    if (!data?.length) return;

    const result = analyze(data);

    setMetric("fTrend", result.direction,
        result.direction === "ALTA" ? "#22c55e" :
        result.direction === "BAIXA" ? "#ef4444" : "#f59e0b"
    );

    setMetric("fScore", `${result.score}/100`);
}

// ---------------- GRÁFICO ----------------

function renderChart() {
    const canvas = $("marketChart");

    if (!canvas || !window.Chart) {
        console.warn("Canvas ou Chart.js não encontrado.");
        return;
    }

    const data = candles[currentPeriod];

    if (!data || !data.length) return;

    const result = analyze(data);

    const labels = data.map(c =>
        new Date(c.time).toLocaleString("pt-BR", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit"
        })
    );

    const close = data.map(c => c.close);

    const buyPoints = data.map((c, i) =>
        i >= 2 && result.buy[i - 2] !== null
            ? c.close
            : null
    );

    const sellPoints = data.map((c, i) =>
        i >= 2 && result.sell[i - 2] !== null
            ? c.close
            : null
    );

    const fast = result.fast || [];
    const medium = result.medium || [];
    const slow = result.slow || [];

    const datasets = [
        {
            label: "BTC/USDT",
            data: close,
            borderColor: "#38bdf8",
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.15
        },
        {
            label: "EMA 9",
            data: fast,
            borderColor: "#facc15",
            borderWidth: 1,
            pointRadius: 0
        },
        {
            label: "EMA 20",
            data: medium,
            borderColor: "#a78bfa",
            borderWidth: 1,
            pointRadius: 0
        },
        {
            label: "EMA 50",
            data: slow,
            borderColor: "#fb923c",
            borderWidth: 1,
            pointRadius: 0
        },
        {
            label: "ALTA",
            data: buyPoints,
            showLine: false,
            pointStyle: "triangle",
            pointRotation: 0,
            pointRadius: 8,
            backgroundColor: "#22c55e",
            borderColor: "#22c55e"
        },
        {
            label: "BAIXA",
            data: sellPoints,
            showLine: false,
            pointStyle: "triangle",
            pointRotation: 180,
            pointRadius: 8,
            backgroundColor: "#ef4444",
            borderColor: "#ef4444"
        }
    ];

    if (chart) chart.destroy();

    chart = new Chart(canvas, {
        type: "line",
        data: { labels, datasets },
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
                    labels: { color: "#cbd5e1" }
                },
                tooltip: {
                    enabled: true
                }
            },
            scales: {
                x: {
                    ticks: {
                        color: "#94a3b8",
                        maxTicksLimit: 8
                    },
                    grid: {
                        color: "rgba(148,163,184,.08)"
                    }
                },
                y: {
                    position: "right",
                    ticks: {
                        color: "#94a3b8"
                    },
                    grid: {
                        color: "rgba(148,163,184,.08)"
                    }
                }
            }
        }
    });

    setMetric(
        "fPrice",
        close.at(-1).toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        })
    );

    updateScoreDisplay();
}

// ---------------- CARDS DE TENDÊNCIA ----------------

function updateTrend(period) {
    const data = candles[period];
    if (!data?.length) return;

    const result = analyze(data);

    const card = $(`trend-${period}`);
    const label = $(`label-${period}`);

    if (label) {
        label.textContent =
            `${result.direction} · Score ${result.score}/100`;
    }

    if (card) {
        card.dataset.trend = result.direction;
        card.style.borderColor =
            result.direction === "ALTA" ? "#22c55e" :
            result.direction === "BAIXA" ? "#ef4444" :
            "#f59e0b";
    }
}

// ---------------- SELEÇÃO DE PERÍODO ----------------

function selectPeriod(period) {
    if (!CONFIG.periods[period]) return;

    currentPeriod = period;

    renderChart();

    document.querySelectorAll("[data-period]").forEach(button => {
        button.classList.toggle(
            "active",
            button.dataset.period === period
        );
    });
}

function setupPeriodButtons() {
    Object.keys(CONFIG.periods).forEach(period => {
        const elements = [
            $(`trend-${period}`),
            $(`label-${period}`)
        ];

        elements.forEach(el => {
            if (!el) return;

            el.style.cursor = "pointer";

            el.addEventListener("click", () => {
                selectPeriod(period);
            });
        });
    });

    document.querySelectorAll("[data-period]").forEach(button => {
        button.addEventListener("click", () => {
            selectPeriod(button.dataset.period);
        });
    });
}

// ---------------- WEBSOCKET FUTURES ----------------

function connectWebSocket() {
    if (socket) {
        socket.onclose = null;
        socket.close();
    }

    const streams = Object.values(CONFIG.periods)
        .map(interval => `${CONFIG.symbol.toLowerCase()}@kline_${interval}`);

    socket = new WebSocket(CONFIG.ws + streams.join("/"));

    socket.onopen = () => {
        status("BINANCE FUTURES CONECTADA", "#22c55e");
        clearTimeout(reconnectTimer);
    };

    socket.onmessage = event => {
        try {
            const packet = JSON.parse(event.data);
            const k = packet.data?.k;

            if (!k) return;

            const period = Object.keys(CONFIG.periods).find(
                p => CONFIG.periods[p] === k.i
            );

            if (!period || !candles[period]) return;

            const candle = {
                time: Number(k.t),
                open: Number(k.o),
                high: Number(k.h),
                low: Number(k.l),
                close: Number(k.c),
                volume: Number(k.v),
                closed: Boolean(k.x)
            };

            const list = candles[period];
            const last = list.length - 1;

            if (list[last].time === candle.time) {
                list[last] = candle;
            } else {
                list.push(candle);
                if (list.length > CONFIG.candleLimit) list.shift();
            }

            updateTrend(period);

            if (period === currentPeriod) {
                renderChart();
            }

        } catch (error) {
            console.error("Erro no WebSocket:", error);
        }
    };

    socket.onerror = error => {
        console.error("WebSocket Futures:", error);
    };

    socket.onclose = () => {
        status("Reconectando Futures...", "#f59e0b");

        clearTimeout(reconnectTimer);

        reconnectTimer = setTimeout(
            connectWebSocket,
            5000
        );
    };
}

// ---------------- RELÓGIO ----------------

function updateClock() {
    const clock = $("clock");

    if (clock) {
        clock.textContent = new Date().toLocaleString("pt-BR");
    }
}

// ---------------- INICIALIZAÇÃO ----------------

async function initializeNexora() {
    createMetricsPanel();

    setupPeriodButtons();

    updateClock();
    setInterval(updateClock, 1000);

    status("CARREGANDO BINANCE FUTURES...");

    const results = await Promise.allSettled(
        Object.keys(CONFIG.periods).map(loadCandles)
    );

    const loaded = results.filter(
        result => result.status === "fulfilled"
    ).length;

    if (loaded === 0) {
        status("ERRO AO CARREGAR CANDLES", "#ef4444");
    } else {
        selectPeriod(currentPeriod);
        status("DADOS FUTURES CARREGADOS", "#22c55e");
    }

    await loadMetrics();

    metricTimer = setInterval(
        loadMetrics,
        CONFIG.refreshMetrics
    );

    connectWebSocket();
}

// ---------------- EXECUTAR ----------------

if (document.readyState === "loading") {
    document.addEventListener(
        "DOMContentLoaded",
        initializeNexora,
        { once: true }
    );
} else {
    initializeNexora();
}
