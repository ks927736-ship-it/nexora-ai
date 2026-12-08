
// NEXORA AI - SCRIPT PRINCIPAL
// Mantém a interface e adiciona candles e setas.

const periodos = ["5M", "15M", "1H", "1D"];
let periodoAtual = "5M";
let dadosDashboard = null;
let graficoNexora = null;
let secaoHistorico = null;

const $ = id => document.getElementById(id);

function atualizarStatus(mensagem, cor = "#00d6c9") {
    const status = document.querySelector(".status");
    if (status) {
        status.innerHTML =
        `<span class="dot" style="background:${cor}"></span> ${mensagem}`;
    }
}

function mostrarTexto(el, texto) {
    if (el) el.textContent = texto;
}

function criarHistorico() {
    if (secaoHistorico) return;

    secaoHistorico = document.createElement("section");
    secaoHistorico.className = "panel";
    secaoHistorico.id = "nexora-history";

    secaoHistorico.innerHTML = `
    <h2>Histórico de mercado</h2>
    <div style="overflow-x:auto">
    <table style="width:100%">
    <thead><tr>
    <th>Horário</th><th>Abertura</th><th>Máxima</th>
    <th>Mínima</th><th>Fechamento</th><th>Volume</th>
    </tr></thead>
    <tbody id="historyBody"></tbody>
    </table></div>`;

    document.querySelector("main")?.appendChild(secaoHistorico);
}

function atualizarHistorico(item) {
    criarHistorico();
    const tbody = $("historyBody");
    if (!tbody) return;

    tbody.innerHTML = "";

    item.candles.slice(-30).reverse().forEach(c => {
        const tr = document.createElement("tr");

        [
            new Date(c.tempo).toLocaleString("pt-BR"),
            c.abertura, c.maxima, c.minima,
            c.fechamento, c.volume
        ].forEach(v => {
            const td = document.createElement("td");
            td.style.padding = "9px";
            td.textContent = typeof v === "number"
                ? v.toLocaleString("pt-BR", {maximumFractionDigits: 2})
                : v;
            tr.appendChild(td);
        });

        tbody.appendChild(tr);
    });
}

const candlesPlugin = {
    id: "nexoraCandles",

    afterDraw(chart) {
        if (!dadosDashboard) return;

        const item = dadosDashboard.periodos[periodoAtual];
        if (!item) return;

        const candles = item.candles;
        const ctx = chart.ctx;
        const xs = chart.scales.x;
        const ys = chart.scales.y;

        const area = chart.chartArea;
        const largura = Math.max(
            2,
            Math.min(12, (area.right-area.left)/candles.length * 0.65)
        );

        ctx.save();

        let tendenciaAnterior = null;

        candles.forEach((c, i) => {
            const valores = [
                Number(c.abertura), Number(c.fechamento),
                Number(c.maxima), Number(c.minima)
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
                x-largura/2,
                Math.min(yAb,yFe),
                largura,
                Math.max(1,Math.abs(yAb-yFe))
            );

            // Mudança de tendência pela MM20
            const mm = Number(c.mm20);

            if (Number.isFinite(mm)) {
                const direcao = fe > mm ? "ALTA" :
                    fe < mm ? "BAIXA" : null;

                if (direcao && tendenciaAnterior &&
                    direcao !== tendenciaAnterior) {

                    ctx.fillStyle = direcao === "ALTA"
                        ? "#16C784" : "#EA3943";

                    ctx.font = "bold 18px Arial";
                    ctx.textAlign = "center";

                    ctx.fillText(
                        direcao === "ALTA" ? "▲" : "▼",
                        x,
                        direcao === "ALTA" ? yMi+18 : yMa-12
                    );
                }

                if (direcao) tendenciaAnterior = direcao;
            }
        });

        ctx.restore();
    }
};

function montarGrafico(item) {
    const candles = item.candles;
    const canvas = $("marketChart");

    if (!canvas || !candles.length) return;

    if (graficoNexora) graficoNexora.destroy();

    graficoNexora = new Chart(canvas, {
        type: "line",

        data: {
            labels: candles.map(c => new Date(c.tempo).toLocaleString("pt-BR")),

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
                    ticks: {color:"#9CAABD", maxTicksLimit:8},
                    grid: {color:"#263447"}
                },
                y: {
                    ticks: {color:"#9CAABD"},
                    grid: {color:"#263447"}
                }
            },

            plugins: {
                legend: {labels:{color:"#FFFFFF"}}
            }
        }
    });

    canvas.parentElement.style.height = "450px";
}

function atualizarTendencias() {
    periodos.forEach(p => {
        const item = dadosDashboard.periodos[p];
        if (!item) return;

        const seta = $("trend-"+p);
        const label = $("label-"+p);

        mostrarTexto(seta,item.tendencia.seta);
        mostrarTexto(label,item.tendencia.direcao);

        if (seta) {
            seta.style.color =
                item.tendencia.direcao === "ALTA" ? "#16C784" :
                item.tendencia.direcao === "BAIXA" ? "#EA3943" :
                "#E5A000";
        }
    });
}

function atualizarIndicadores(item) {
    const indicadores = document.querySelectorAll(".indicator");

    const valores = [
        item.indicadores.rsi,
        item.indicadores.mm20,
        item.indicadores.banda_inferior != null &&
        item.indicadores.banda_superior != null
        ? `${item.indicadores.banda_inferior.toFixed(2)} – ${item.indicadores.banda_superior.toFixed(2)}`
        : null
    ];

    indicadores.forEach((el,i) => {
        const strong = el.querySelector("strong");
        if (strong) {
            const v = valores[i];
            strong.textContent = v == null
                ? "Indisponível"
                : typeof v === "number" ? v.toFixed(2) : v;
        }
    });
}

function atualizarAnalise(item) {
    const box = document.querySelectorAll(".bottom .panel")[1];
    if (!box) return;

    const t = item.tendencia;
    const cor = t.direcao === "ALTA" ? "#16C784" :
        t.direcao === "BAIXA" ? "#EA3943" : "#E5A000";

    box.innerHTML = `
    <h2>Análise NEXORA AI</h2>
    <h3 style="color:${cor}">${t.seta} ${t.direcao}</h3>
    <p>Classificação técnica do período ${periodoAtual}.</p>
    <p>Pontuação estatística: ${t.pontuacao ?? "N/D"}</p>
    <p>RSI: ${t.rsi ?? "N/D"}</p>
    <div class="notice">Análise educacional, sem garantia de resultados.</div>`;
}

function selecionarPeriodo(p) {
    if (!dadosDashboard?.periodos[p]) return;

    periodoAtual = p;
    const item = dadosDashboard.periodos[p];

    montarGrafico(item);
    atualizarIndicadores(item);
    atualizarAnalise(item);
    atualizarHistorico(item);

    document.querySelectorAll(".nav-link").forEach(a => {
        a.classList.toggle("active",a.dataset.menu === p);
    });
}

async function carregarDashboard() {
    try {
        const resposta = await fetch(
            "dashboard.json?t="+Date.now(),
            {cache:"no-store"}
        );

        if (!resposta.ok) throw new Error("Dados indisponíveis");

        dadosDashboard = await resposta.json();

        atualizarTendencias();
        selecionarPeriodo(periodoAtual);

        const motor = document.querySelector(".cards .card:nth-child(3)");
        if (motor) {
            motor.querySelector("h2").textContent = "CONECTADO";
            motor.querySelector("p").textContent = "Motor estatístico ativo";
        }

        atualizarStatus(
            "DADOS CARREGADOS · "+
            new Date(dadosDashboard.atualizado).toLocaleTimeString("pt-BR")
        );

    } catch(e) {
        console.error(e);
        atualizarStatus("AGUARDANDO ARQUIVO DE DADOS","#E5A000");
    }
}

function configurarMenus() {
    const links = document.querySelectorAll(".sidebar nav a");

    const destinos = [
        () => document.querySelector("header"),
        () => document.querySelector(".panel"),
        () => document.querySelector(".bottom"),
        () => secaoHistorico,
        () => document.querySelector(".bottom .notice")
    ];

    links.forEach((link,i) => {
        link.style.cursor = "pointer";

        link.addEventListener("click",() => {
            if (i===3) criarHistorico();

            destinos[i]()?.scrollIntoView({
                behavior:"smooth",block:"start"
            });

            links.forEach(a=>a.classList.remove("active"));
            link.classList.add("active");
        });
    });
}

function configurarCartoesPeriodo() {
    document.querySelectorAll("#trendCards .card").forEach((card,i) => {
        card.style.cursor="pointer";
        card.addEventListener("click",() => {
            if(periodos[i]) {
                selecionarPeriodo(periodos[i]);
                document.querySelector(".panel")?.scrollIntoView({
                    behavior:"smooth"
                });
            }
        });
    });
}

function updateClock() {
    const clock=$("clock");
    if(clock) clock.textContent=new Date().toLocaleTimeString("pt-BR");
}

updateClock();
setInterval(updateClock,1000);
configurarMenus();
configurarCartoesPeriodo();
carregarDashboard();
setInterval(carregarDashboard,30000);
