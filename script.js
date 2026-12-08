
// ==========================================
// NEXORA AI - BTC/USDT EM TEMPO REAL
// Binance REST + WebSocket
// ==========================================

const periodos = ["5M", "15M", "1H", "1D"];

const configuracao = {
    simbolo: "BTCUSDT",
    quantidadeCandles: 150,
    api: "https://api.binance.com/api/v3/klines",
    websocket: "wss://stream.binance.com:9443/stream?streams="
};

const intervalosBinance = {
    "5M": "5m",
    "15M": "15m",
    "1H": "1h",
    "1D": "1d"
};

const $ = id => document.getElementById(id);
const FUSO = "America/Sao_Paulo";

let periodoAtual = "5M";
let dadosDashboard = { periodos: {} };
let dadosBrutos = {};
let graficoNexora = null;
let secaoHistorico = null;
let conexaoWS = null;
let reconexaoTimer = null;
let intervaloReconexao = 2000;
let carregando = false;

// ==========================================
// STATUS E FORMATAÇÃO
// ==========================================

function atualizarStatus(mensagem, cor = "#00d6c9") {
    const status = document.querySelector(".status");

    if (status) {
        status.innerHTML =
            `<span class="dot" style="background:${cor}"></span> ${mensagem}`;
    }
}

function mostrarTexto(el, texto) {
    if (el) el.textContent = texto ?? "N/D";
}

function formatarPreco(valor) {
    return Number(valor).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

function formatarHorario(tempo) {
    return new Date(tempo).toLocaleString("pt-BR", {
        timeZone: FUSO,
        hour12: false
    });
}

function atualizarRelogio() {
    const clock = $("clock");

    if (clock) {
        clock.textContent = new Date().toLocaleTimeString(
            "pt-BR",
            {
                timeZone: FUSO,
                hour12: false
            }
        );
    }
}

// ==========================================
// INDICADORES
// ==========================================

function calcularMedia(valores, periodo) {
    return valores.map((_, i) => {
        if (i < periodo - 1) return null;

        const fatia = valores.slice(i - periodo + 1, i + 1);

        return fatia.reduce((a, b) => a + b, 0) / periodo;
    });
}

function calcularRSI(valores, periodo = 14) {
    return valores.map((_, i) => {
        if (i < periodo) return null;

        let ganhos = 0;
        let perdas = 0;

        for (let j = i - periodo + 1; j <= i; j++) {
            const diferenca = valores[j] - valores[j - 1];

            if (diferenca > 0) ganhos += diferenca;
            else perdas += Math.abs(diferenca);
        }

        const mediaGanhos = ganhos / periodo;
        const mediaPerdas = perdas / periodo;

        if (mediaPerdas === 0) return 100;

        const rs = mediaGanhos / mediaPerdas;

        return 100 - (100 / (1 + rs));
    });
}

function calcularBollinger(valores, periodo = 20) {
    return valores.map((_, i) => {
        if (i < periodo - 1) return null;

        const fatia = valores.slice(i - periodo + 1, i + 1);
        const media = fatia.reduce((a, b) => a + b, 0) / periodo;

        const variancia = fatia.reduce(
            (soma, v) => soma + Math.pow(v - media, 2),
            0
        ) / periodo;

        const desvio = Math.sqrt(variancia);

        return {
            inferior: media - 2 * desvio,
            superior: media + 2 * desvio
        };
    });
}

// ==========================================
// CLASSIFICAÇÃO DESCRITIVA
// ==========================================

function analisarMercado(candles, medias, rsi) {
    if (!candles.length) {
        return {
            direcao: "AGUARDANDO",
            seta: "↔",
            pontuacao: "N/D",
            rsi: "N/D"
        };
    }

    const ultimo = candles[candles.length - 1];
    const mm20 = medias.mm20.at(-1);
    const mm50 = medias.mm50.at(-1);
    const ultimoRSI = rsi.at(-1);

    let pontos = 0;

    if (mm20 != null) {
        pontos += ultimo.fechamento > mm20 ? 1 : -1;
    }

    if (mm50 != null) {
        pontos += ultimo.fechamento > mm50 ? 1 : -1;
    }

    if (mm20 != null && mm50 != null) {
        if (mm20 > mm50) pontos++;
        else if (mm20 < mm50) pontos--;
    }

    let direcao = "LATERAL";
    let seta = "↔";

    if (pontos >= 2) {
        direcao = "ALTA";
        seta = "▲";
    } else if (pontos <= -2) {
        direcao = "BAIXA";
        seta = "▼";
    }

    return {
        direcao,
        seta,
        pontuacao: `${pontos}/3`,
        rsi: ultimoRSI != null ? ultimoRSI.toFixed(2) : "N/D"
    };
}

// ==========================================
// PROCESSAMENTO DOS DADOS
// ==========================================

function processarCandles(resposta) {
    const candles = resposta.map(c => ({
        tempo: Number(c[0]),
        fechamentoTempo: Number(c[6]),
        abertura: Number(c[1]),
        maxima: Number(c[2]),
        minima: Number(c[3]),
        fechamento: Number(c[4]),
        volume: Number(c[5])
    }));

    const fechamentos = candles.map(c => c.fechamento);

    const mm20 = calcularMedia(fechamentos, 20);
    const mm50 = calcularMedia(fechamentos, 50);
    const rsi = calcularRSI(fechamentos);
    const bollinger = calcularBollinger(fechamentos);

    candles.forEach((c, i) => {
        c.mm20 = mm20[i];
        c.mm50 = mm50[i];
        c.rsi = rsi[i];

        c.banda_inferior = bollinger[i]?.inferior ?? null;
        c.banda_superior = bollinger[i]?.superior ?? null;
    });

    const tendencia = analisarMercado(
        candles,
        { mm20, mm50 },
        rsi
    );

    const ultimo = candles.at(-1);

    return {
        candles,
        tendencia,
        indicadores: {
            rsi: ultimo?.rsi,
            mm20: ultimo?.mm20,
            mm50: ultimo?.mm50,
            banda_inferior: ultimo?.banda_inferior,
            banda_superior: ultimo?.banda_superior
        }
    };
}

// ==========================================
// HISTÓRICO INICIAL - BINANCE
// ==========================================

async function buscarPeriodo(periodo) {
    const url = new URL(configuracao.api);

    url.searchParams.set("symbol", configuracao.simbolo);
    url.searchParams.set("interval", intervalosBinance[periodo]);
    url.searchParams.set("limit", configuracao.quantidadeCandles);

    const resposta = await fetch(url.toString(), {
        cache: "no-store"
    });

    if (!resposta.ok) {
        throw new Error(`Erro Binance ${resposta.status}`);
    }

    const dados = await resposta.json();

    if (!Array.isArray(dados) || !dados.length) {
        throw new Error(`Sem dados em ${periodo}`);
    }

    dadosBrutos[periodo] = dados;

    return processarCandles(dados);
}

// ==========================================
// WEBSOCKET - ATUALIZAÇÃO AO VIVO
// ==========================================

function conectarWebSocket() {
    if (
        conexaoWS &&
        (
            conexaoWS.readyState === WebSocket.OPEN ||
            conexaoWS.readyState === WebSocket.CONNECTING
        )
    ) {
        return;
    }

    const streams = periodos.map(p =>
        `btcusdt@kline_${intervalosBinance[p]}`
    ).join("/");

    const url = configuracao.websocket + streams;

    atualizarStatus("CONECTANDO AO MERCADO...", "#E5A000");

    conexaoWS = new WebSocket(url);

    conexaoWS.onopen = () => {
        intervaloReconexao = 2000;

        atualizarStatus(
            "BINANCE AO VIVO · WEBSOCKET CONECTADO",
            "#16C784"
        );

        console.log("NEXORA: WebSocket conectado.");
    };

    conexaoWS.onmessage = evento => {
        try {
            const mensagem = JSON.parse(evento.data);
            const dados = mensagem.data;

            if (!dados || !dados.k) return;

            const k = dados.k;

            const periodo = Object.keys(intervalosBinance).find(
                p => intervalosBinance[p] === k.i
            );

            if (!periodo) return;

            const novoCandle = [
                Number(k.t),
                k.o,
                k.h,
                k.l,
                k.c,
                k.v,
                Number(k.T),
                k.q,
                Number(k.n),
                k.V,
                k.Q,
                "0"
            ];

            if (!dadosBrutos[periodo]) {
                dadosBrutos[periodo] = [];
            }

            const lista = dadosBrutos[periodo];

            const ultimo = lista.at(-1);

            if (ultimo && Number(ultimo[0]) === Number(k.t)) {
                // Atualiza o candle que ainda está em formação
                lista[lista.length - 1] = novoCandle;
            } else {
                // Começou um novo candle
                lista.push(novoCandle);
            }

            while (
                lista.length > configuracao.quantidadeCandles
            ) {
                lista.shift();
            }

            dadosDashboard.periodos[periodo] =
                processarCandles(lista);

            if (periodo === periodoAtual) {
                atualizarInterface(dadosDashboard.periodos[periodo]);
            }

            atualizarTendencias();

            atualizarStatus(
                `MERCADO AO VIVO · ${new Date().toLocaleTimeString(
                    "pt-BR",
                    { timeZone: FUSO, hour12: false }
                )}`,
                "#16C784"
            );

        } catch (erro) {
            console.error("Erro ao processar WebSocket:", erro);
        }
    };

    conexaoWS.onerror = erro => {
        console.error("Erro WebSocket:", erro);
    };

    conexaoWS.onclose = () => {
        atualizarStatus(
            "CONEXÃO INTERROMPIDA · RECONEXÃO",
            "#E5A000"
        );

        if (reconexaoTimer) {
            clearTimeout(reconexaoTimer);
        }

        reconexaoTimer = setTimeout(() => {
            conectarWebSocket();
        }, intervaloReconexao);

        intervaloReconexao = Math.min(
            intervaloReconexao * 2,
            30000
        );
    };
}

// ==========================================
// CARREGAMENTO INICIAL
// ==========================================

async function carregarDashboard() {
    if (carregando) return;

    carregando = true;

    try {
        const resultados = await Promise.allSettled(
            periodos.map(p => buscarPeriodo(p))
        );

        let sucessos = 0;

        resultados.forEach((resultado, i) => {
            const periodo = periodos[i];

            if (resultado.status === "fulfilled") {
                dadosDashboard.periodos[periodo] = resultado.value;
                sucessos++;
            } else {
                console.error(periodo, resultado.reason);
            }
        });

        if (!sucessos) {
            throw new Error("Falha ao carregar dados Binance");
        }

        atualizarTendencias();

        if (!dadosDashboard.periodos[periodoAtual]) {
            const primeiro = periodos.find(
                p => dadosDashboard.periodos[p]
            );

            selecionarPeriodo(primeiro);
        } else {
            atualizarInterface(
                dadosDashboard.periodos[periodoAtual]
            );
        }

        const motor = document.querySelector(
            ".cards .card:nth-child(3)"
        );

        if (motor) {
            const h2 = motor.querySelector("h2");
            const p = motor.querySelector("p");

            if (h2) h2.textContent = "CONECTADO";
            if (p) p.textContent = "Binance BTC/USDT";
        }

        conectarWebSocket();

        if (sucessos < 4) {
            atualizarStatus(
                `DADOS PARCIAIS · ${sucessos}/4 PERÍODOS`,
                "#E5A000"
            );
        }

    } catch (erro) {
        console.error("Erro NEXORA:", erro);

        atualizarStatus(
            "ERRO AO CARREGAR HISTÓRICO",
            "#EA3943"
        );

    } finally {
        carregando = false;
    }
}

// ==========================================
// DESENHO DOS CANDLES
// ==========================================

const candlesPlugin = {
    id: "nexoraCandles",

    afterDraw(chart) {
        const item = dadosDashboard.periodos?.[periodoAtual];

        if (!item?.candles) return;

        const candles = item.candles;
        const ctx = chart.ctx;
        const xs = chart.scales.x;
        const ys = chart.scales.y;

        if (!xs || !ys || !chart.chartArea) return;

        const area = chart.chartArea;

        const largura = Math.max(
            2,
            Math.min(12, area.width / 80 * 0.65)
        );

        ctx.save();

        candles.forEach((c, i) => {
            const x = xs.getPixelForValue(i);

            if (x < area.left - 15 || x > area.right + 15) {
                return;
            }

            const cor = c.fechamento >= c.abertura
                ? "#16C784"
                : "#EA3943";

            const yAb = ys.getPixelForValue(c.abertura);
            const yFe = ys.getPixelForValue(c.fechamento);
            const yMa = ys.getPixelForValue(c.maxima);
            const yMi = ys.getPixelForValue(c.minima);

            ctx.strokeStyle = cor;
            ctx.lineWidth = 1.5;

            // Pavio
            ctx.beginPath();
            ctx.moveTo(x, yMa);
            ctx.lineTo(x, yMi);
            ctx.stroke();

            // Corpo
            ctx.fillStyle = cor;

            ctx.fillRect(
                x - largura / 2,
                Math.min(yAb, yFe),
                largura,
                Math.max(1, Math.abs(yAb - yFe))
            );
        });

        ctx.restore();
    }
};

// ==========================================
// GRÁFICO PRINCIPAL
// ==========================================

function montarGrafico(item) {
    const candles = item?.candles;
    const canvas = $("marketChart");

    if (!canvas || !candles?.length) return;

    if (typeof Chart === "undefined") {
        atualizarStatus("CHART.JS INDISPONÍVEL", "#EA3943");
        return;
    }

    const labels = candles.map(c =>
        new Date(c.tempo).toLocaleTimeString("pt-BR", {
            timeZone: FUSO,
            hour: "2-digit",
            minute: "2-digit"
        })
    );

    const fechamentos = candles.map(c => c.fechamento);
    const medias = candles.map(c => c.mm20);
    const maximas = candles.map(c => c.maxima);
    const minimas = candles.map(c => c.minima);

    if (graficoNexora) {
        graficoNexora.data.labels = labels;
        graficoNexora.data.datasets[0].data = fechamentos;
        graficoNexora.data.datasets[1].data = medias;
        graficoNexora.data.datasets[2].data = maximas;
        graficoNexora.data.datasets[3].data = minimas;

        graficoNexora.update("none");
        return;
    }

    if (canvas.parentElement) {
        canvas.parentElement.style.height = "450px";
    }

    graficoNexora = new Chart(canvas, {
        type: "line",

        data: {
            labels,

            datasets: [
                {
                    label: "BTC/USDT",
                    data: fechamentos,
                    borderColor: "transparent",
                    pointRadius: 0,
                    borderWidth: 0
                },
                {
                    label: "Média móvel 20",
                    data: medias,
                    borderColor: "#F5A623",
                    borderWidth: 1.5,
                    pointRadius: 0,
                    spanGaps: true
                },
                {
                    label: "Máxima",
                    data: maximas,
                    borderColor: "transparent",
                    pointRadius: 0,
                    borderWidth: 0
                },
                {
                    label: "Mínima",
                    data: minimas,
                    borderColor: "transparent",
                    pointRadius: 0,
                    borderWidth: 0
                }
            ]
        },

        plugins: [candlesPlugin],

        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,

            interaction: {
                intersect: false,
                mode: "index"
            },

            scales: {
                x: {
                    min: Math.max(0, candles.length - 80),
                    max: candles.length - 1,

                    ticks: {
                        color: "#9CAABD",
                        maxTicksLimit: 8
                    },

                    grid: {
                        color: "#263447"
                    }
                },

                y: {
                    ticks: {
                        color: "#9CAABD"
                    },

                    grid: {
                        color: "#263447"
                    }
                }
            },

            plugins: {
                legend: {
                    labels: {
                        color: "#FFFFFF",
                        filter: item => item.text !== "Máxima" &&
                                        item.text !== "Mínima"
                    }
                }
            }
        }
    });
}

// ==========================================
// HISTÓRICO
// ==========================================

function criarHistorico() {
    if (secaoHistorico) return;

    secaoHistorico = document.createElement("section");
    secaoHistorico.className = "panel";
    secaoHistorico.id = "nexora-history";

    secaoHistorico.innerHTML = `
        <h2>Histórico de mercado BTC/USDT</h2>
        <div style="overflow-x:auto">
            <table style="width:100%">
                <thead>
                    <tr>
                        <th>Horário</th>
                        <th>Abertura</th>
                        <th>Máxima</th>
                        <th>Mínima</th>
                        <th>Fechamento</th>
                        <th>Volume</th>
                    </tr>
                </thead>
                <tbody id="historyBody"></tbody>
            </table>
        </div>
    `;

    document.querySelector("main")?.appendChild(secaoHistorico);
}

function atualizarHistorico(item) {
    criarHistorico();

    const tbody = $("historyBody");

    if (!tbody || !item?.candles) return;

    tbody.innerHTML = "";

    item.candles.slice(-30).reverse().forEach(c => {
        const tr = document.createElement("tr");

        [
            formatarHorario(c.tempo),
            c.abertura,
            c.maxima,
            c.minima,
            c.fechamento,
            c.volume
        ].forEach(v => {
            const td = document.createElement("td");

            td.style.padding = "9px";

            td.textContent = typeof v === "number"
                ? v.toLocaleString("pt-BR", {
                    maximumFractionDigits: 2
                })
                : v ?? "N/D";

            tr.appendChild(td);
        });

        tbody.appendChild(tr);
    });
}

// ==========================================
// INDICADORES NA TELA
// ==========================================

function atualizarIndicadores(item) {
    const indicadores = document.querySelectorAll(".indicator");
    const dados = item?.indicadores || {};

    const valores = [
        dados.rsi,
        dados.mm20,
        dados.banda_inferior != null &&
        dados.banda_superior != null
            ? `${formatarPreco(dados.banda_inferior)} – ${formatarPreco(dados.banda_superior)}`
            : null
    ];

    indicadores.forEach((el, i) => {
        const strong = el.querySelector("strong");
        if (!strong) return;

        const v = valores[i];

        strong.textContent = v == null
            ? "Indisponível"
            : typeof v === "number"
                ? v.toFixed(2)
                : v;
    });
}

// ==========================================
// ANÁLISE DESCRITIVA
// ==========================================

function atualizarAnalise(item) {
    const box = document.querySelectorAll(".bottom .panel")[1];

    if (!box || !item?.tendencia) return;

    const t = item.tendencia;

    const cor = t.direcao === "ALTA" ? "#16C784" :
        t.direcao === "BAIXA" ? "#EA3943" :
        "#E5A000";

    box.innerHTML = `
        <h2>Análise NEXORA AI</h2>
        <h3 style="color:${cor}">${t.seta} ${t.direcao}</h3>
        <p>Classificação descritiva do período ${periodoAtual}.</p>
        <p>Pontuação dos indicadores: ${t.pontuacao}</p>
        <p>RSI: ${t.rsi}</p>
        <div class="notice">
            Indicadores educacionais baseados nos dados do mercado.
            Não representam previsão garantida.
        </div>
    `;
}

// ==========================================
// TENDÊNCIAS DOS PERÍODOS
// ==========================================

function atualizarTendencias() {
    periodos.forEach(p => {
        const item = dadosDashboard.periodos[p];

        if (!item?.tendencia) return;

        const seta = $("trend-" + p);
        const label = $("label-" + p);

        mostrarTexto(seta, item.tendencia.seta);
        mostrarTexto(label, item.tendencia.direcao);

        if (seta) {
            seta.style.color =
                item.tendencia.direcao === "ALTA" ? "#16C784" :
                item.tendencia.direcao === "BAIXA" ? "#EA3943" :
                "#E5A000";
        }
    });
}

// ==========================================
// INTERFACE
// ==========================================

function atualizarInterface(item) {
    montarGrafico(item);
    atualizarIndicadores(item);
    atualizarAnalise(item);
    atualizarHistorico(item);
    atualizarBotoesPeriodo();
}

function selecionarPeriodo(p) {
    if (!dadosDashboard.periodos?.[p]) return;

    periodoAtual = p;

    atualizarInterface(dadosDashboard.periodos[p]);
}

// ==========================================
// BOTÕES DE PERÍODO
// ==========================================

function configurarBotoesPeriodo() {
    const titulo = document.querySelector(".panel-title");

    if (!titulo || document.querySelector(".period-selector")) return;

    const seletor = document.createElement("div");

    seletor.className = "period-selector";
    seletor.style.cssText =
        "display:flex;gap:7px;flex-wrap:wrap;margin:12px 0;";

    periodos.forEach(p => {
        const botao = document.createElement("button");

        botao.type = "button";
        botao.textContent = p;
        botao.dataset.period = p;
        botao.className = "period-btn";

        botao.style.cssText = `
            padding:9px 16px;
            border-radius:7px;
            border:1px solid #263447;
            background:#172638;
            color:#9CAABD;
            cursor:pointer;
            font-weight:bold;
        `;

        botao.addEventListener("click", () => selecionarPeriodo(p));

        seletor.appendChild(botao);
    });

    titulo.appendChild(seletor);
}

function atualizarBotoesPeriodo() {
    document.querySelectorAll(".period-btn").forEach(botao => {
        const ativo = botao.dataset.period === periodoAtual;

        botao.style.background = ativo ? "#00d6c9" : "#172638";
        botao.style.color = ativo ? "#071421" : "#9CAABD";
        botao.style.borderColor = ativo ? "#00d6c9" : "#263447";
    });
}

// ==========================================
// MENUS
// ==========================================

function configurarMenus() {
    const links = document.querySelectorAll(".sidebar nav a");

    const destinos = [
        () => document.querySelector("header"),
        () => document.querySelector(".panel"),
        () => document.querySelector(".bottom"),
        () => secaoHistorico,
        () => document.querySelector(".bottom .notice")
    ];

    links.forEach((link, i) => {
        link.style.cursor = "pointer";

        link.addEventListener("click", () => {
            if (i === 3) criarHistorico();

            destinos[i]?.()?.scrollIntoView({
                behavior: "smooth",
                block: "start"
            });

            links.forEach(a => a.classList.remove("active"));
            link.classList.add("active");
        });
    });
}

// ==========================================
// CARTÕES DE PERÍODO
// ==========================================

function configurarCartoesPeriodo() {
    document.querySelectorAll("#trendCards .card").forEach((card, i) => {
        card.style.cursor = "pointer";

        card.addEventListener("click", () => {
            if (periodos[i]) {
                selecionarPeriodo(periodos[i]);

                document.querySelector(".panel")?.scrollIntoView({
                    behavior: "smooth"
                });
            }
        });
    });
}

// ==========================================
// INICIALIZAÇÃO
// ==========================================

atualizarRelogio();
setInterval(atualizarRelogio, 1000);

configurarMenus();
configurarCartoesPeriodo();
configurarBotoesPeriodo();

carregarDashboard();

// ==========================================
// FIM NEXORA AI
// ==========================================
