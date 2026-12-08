
// ==========================================
// NEXORA AI - SCRIPT PRINCIPAL
// Versão com seletor de períodos integrado
// ==========================================

const periodos = ["5M", "15M", "1H", "1D"];

let periodoAtual = "5M";
let dadosDashboard = null;
let graficoNexora = null;
let secaoHistorico = null;

const $ = id => document.getElementById(id);

// ==========================================
// STATUS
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

// ==========================================
// HISTÓRICO
// ==========================================

function criarHistorico() {
    if (secaoHistorico) return;

    secaoHistorico = document.createElement("section");
    secaoHistorico.className = "panel";
    secaoHistorico.id = "nexora-history";

    secaoHistorico.innerHTML = `
        <h2>Histórico de mercado</h2>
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
            new Date(c.tempo).toLocaleString("pt-BR"),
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
// DESENHO DOS CANDLES
// ==========================================

const candlesPlugin = {
    id: "nexoraCandles",

    afterDraw(chart) {
        if (!dadosDashboard) return;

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
            Math.min(
                12,
                (area.right - area.left) / candles.length * 0.65
            )
        );

        ctx.save();

        let tendenciaAnterior = null;

        candles.forEach((c, i) => {
            const valores = [
                Number(c.abertura),
                Number(c.fechamento),
                Number(c.maxima),
                Number(c.minima)
            ];

            if (!valores.every(Number.isFinite)) return;

            const [ab, fe, ma, mi] = valores;

            const x = xs.getPixelForValue(i);

            const cor = fe >= ab ? "#16C784" : "#EA3943";

            const yAb = ys.getPixelForValue(ab);
            const yFe = ys.getPixelForValue(fe);
            const yMa = ys.getPixelForValue(ma);
            const yMi = ys.getPixelForValue(mi);

            // Pavio
            ctx.strokeStyle = cor;
            ctx.lineWidth = 1.5;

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

            // Mudança de tendência pela MM20
            if (c.mm20 == null) return;

            const mm = Number(c.mm20);

            if (!Number.isFinite(mm)) return;

            const direcao = fe > mm ? "ALTA" :
                fe < mm ? "BAIXA" : null;

            if (
                direcao &&
                tendenciaAnterior &&
                direcao !== tendenciaAnterior
            ) {
                ctx.fillStyle = direcao === "ALTA"
                    ? "#16C784"
                    : "#EA3943";

                ctx.font = "bold 18px Arial";
                ctx.textAlign = "center";

                ctx.fillText(
                    direcao === "ALTA" ? "▲" : "▼",
                    x,
                    direcao === "ALTA" ? yMi + 18 : yMa - 12
                );
            }

            if (direcao) tendenciaAnterior = direcao;
        });

        ctx.restore();
    }
};

// ==========================================
// SELETOR DE PERÍODOS
// ==========================================

function configurarBotoesPeriodo() {
    const titulo = document.querySelector(".panel-title");

    if (!titulo || document.querySelector(".period-selector")) return;

    const seletor = document.createElement("div");

    seletor.className = "period-selector";

    seletor.style.display = "flex";
    seletor.style.gap = "7px";
    seletor.style.flexWrap = "wrap";
    seletor.style.margin = "12px 0";

    periodos.forEach(p => {
        const botao = document.createElement("button");

        botao.type = "button";
        botao.textContent = p;
        botao.dataset.period = p;
        botao.className = "period-btn";

        botao.style.padding = "9px 16px";
        botao.style.borderRadius = "7px";
        botao.style.border = "1px solid #263447";
        botao.style.background = "#172638";
        botao.style.color = "#9CAABD";
        botao.style.cursor = "pointer";
        botao.style.fontWeight = "bold";

        botao.addEventListener("click", () => {
            selecionarPeriodo(p);
        });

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
// GRÁFICO
// ==========================================

function montarGrafico(item) {
    const candles = item?.candles;
    const canvas = $("marketChart");

    if (!canvas || !candles?.length) return;

    if (typeof Chart === "undefined") {
        atualizarStatus("BIBLIOTECA DO GRÁFICO INDISPONÍVEL", "#EA3943");
        return;
    }

    if (graficoNexora) {
        graficoNexora.destroy();
        graficoNexora = null;
    }

    canvas.parentElement.style.height = "450px";

    graficoNexora = new Chart(canvas, {
        type: "line",

        data: {
            labels: candles.map(c =>
                new Date(c.tempo).toLocaleString("pt-BR")
            ),

            datasets: [
                {
                    label: "Escala BTC/USDT",

                    data: candles.map(c => Number(c.fechamento)),

                    borderColor: "transparent",
                    pointRadius: 0,
                    borderWidth: 0
                },

                {
                    label: "Média móvel 20",

                    data: candles.map(c => c.mm20 ?? null),

                    borderColor: "#F5A623",
                    borderWidth: 1.5,
                    pointRadius: 0,
                    spanGaps: true
                }
            ]
        },

        plugins: [candlesPlugin],

        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,

            scales: {
                x: {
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
                        color: "#FFFFFF"
                    }
                }
            }
        }
    });
}

// ==========================================
// TENDÊNCIAS
// ==========================================

function atualizarTendencias() {
    if (!dadosDashboard?.periodos) return;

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
// INDICADORES
// ==========================================

function atualizarIndicadores(item) {
    const indicadores = document.querySelectorAll(".indicator");

    const dados = item?.indicadores || {};

    const valores = [
        dados.rsi,
        dados.mm20,

        dados.banda_inferior != null &&
        dados.banda_superior != null
            ? `${Number(dados.banda_inferior).toFixed(2)} – ${Number(dados.banda_superior).toFixed(2)}`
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
// ANÁLISE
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

        <h3 style="color:${cor}">
            ${t.seta ?? "↔"} ${t.direcao ?? "INDEFINIDA"}
        </h3>

        <p>Classificação técnica do período ${periodoAtual}.</p>

        <p>Pontuação estatística: ${t.pontuacao ?? "N/D"}</p>

        <p>RSI: ${t.rsi ?? "N/D"}</p>

        <div class="notice">
            Análise educacional, sem garantia de resultados.
        </div>
    `;
}

// ==========================================
// SELEÇÃO DE PERÍODO
// ==========================================

function selecionarPeriodo(p) {
    if (!dadosDashboard?.periodos?.[p]) {
        console.warn("Período indisponível:", p);
        return;
    }

    periodoAtual = p;

    const item = dadosDashboard.periodos[p];

    montarGrafico(item);
    atualizarIndicadores(item);
    atualizarAnalise(item);
    atualizarHistorico(item);
    atualizarBotoesPeriodo();

    document.querySelectorAll(".nav-link").forEach(a => {
        a.classList.toggle("active", a.dataset.menu === p);
    });
}

// ==========================================
// CARREGAMENTO DOS DADOS
// ==========================================

async function carregarDashboard() {
    try {
        const resposta = await fetch(
            "dashboard.json?t=" + Date.now(),
            {
                cache: "no-store"
            }
        );

        if (!resposta.ok) {
            throw new Error("Dados indisponíveis");
        }

        const novosDados = await resposta.json();

        if (!novosDados.periodos) {
            throw new Error("Estrutura de períodos inválida");
        }

        dadosDashboard = novosDados;

        atualizarTendencias();

        if (!dadosDashboard.periodos[periodoAtual]) {
            periodoAtual = "5M";
        }

        selecionarPeriodo(periodoAtual);

        const motor = document.querySelector(
            ".cards .card:nth-child(3)"
        );

        if (motor) {
            const h2 = motor.querySelector("h2");
            const p = motor.querySelector("p");

            if (h2) h2.textContent = "CONECTADO";
            if (p) p.textContent = "Motor estatístico ativo";
        }

        atualizarStatus(
            "DADOS CARREGADOS · " +
            new Date(dadosDashboard.atualizado).toLocaleTimeString("pt-BR")
        );

    } catch (e) {
        console.error("Erro NEXORA:", e);

        atualizarStatus(
            "AGUARDANDO ARQUIVO DE DADOS",
            "#E5A000"
        );
    }
}

// ==========================================
// MENUS LATERAIS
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
// CARTÕES DE TENDÊNCIA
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
// RELÓGIO
// ==========================================

function updateClock() {
    const clock = $("clock");

    if (clock) {
        clock.textContent = new Date().toLocaleTimeString("pt-BR");
    }
}

// ==========================================
// INICIALIZAÇÃO
// ==========================================

updateClock();

setInterval(updateClock, 1000);

configurarMenus();
configurarCartoesPeriodo();
configurarBotoesPeriodo();

carregarDashboard();

setInterval(carregarDashboard, 30000);
