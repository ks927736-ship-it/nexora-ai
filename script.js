
// ==========================================
// NEXORA AI - MOTOR BTC/USDT
// Binance API - Versão com navegação
// ==========================================

const periodos = ["5M", "15M", "1H", "1D"];

const configuracao = {
    simbolo: "BTCUSDT",
    intervaloAtualizacao: 15000,
    quantidadeCandles: 150,
    api: "https://api.binance.com/api/v3/klines"
};

const intervalosBinance = {
    "5M": "5m",
    "15M": "15m",
    "1H": "1h",
    "1D": "1d"
};

let periodoAtual = "5M";
let dadosDashboard = { periodos: {} };
let graficoNexora = null;
let secaoHistorico = null;
let carregando = false;

let navegacaoManual = false;
let arrastandoGrafico = false;
let inicioArraste = 0;
let limiteInicio = 0;
let limiteFim = 0;

const $ = id => document.getElementById(id);

const FUSO = "America/Sao_Paulo";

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

// ==========================================
// INDICADORES MATEMÁTICOS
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
// ANÁLISE ESTATÍSTICA
// ==========================================

function analisarMercado(candles, medias, rsi) {
    const ultimo = candles[candles.length - 1];
    const mm20 = medias.mm20.at(-1);
    const mm50 = medias.mm50.at(-1);
    const ultimoRSI = rsi.at(-1);

    let pontos = 0;

    if (mm20 != null && ultimo.fechamento > mm20) pontos++;
    else if (mm20 != null) pontos--;

    if (mm50 != null && ultimo.fechamento > mm50) pontos++;
    else if (mm50 != null) pontos--;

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
// PROCESSAMENTO DOS CANDLES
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

    const ultimo = candles[candles.length - 1];

    return {
        candles,
        tendencia,

        indicadores: {
            rsi: ultimo.rsi,
            mm20: ultimo.mm20,
            mm50: ultimo.mm50,
            banda_inferior: ultimo.banda_inferior,
            banda_superior: ultimo.banda_superior
        }
    };
}

// ==========================================
// CONEXÃO BINANCE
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
        throw new Error(`Sem candles em ${periodo}`);
    }

    return processarCandles(dados);
}

// ==========================================
// CARREGAMENTO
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
            throw new Error("Falha na conexão Binance");
        }

        atualizarTendencias();

        let item = dadosDashboard.periodos[periodoAtual];

        if (!item) {
            const primeiro = periodos.find(
                p => dadosDashboard.periodos[p]
            );

            selecionarPeriodo(primeiro);
            item = dadosDashboard.periodos[primeiro];
        } else {
            atualizarInterface(item);
        }

        const ultimoCandle = item?.candles?.at(-1);

        const horario = ultimoCandle
            ? new Date(ultimoCandle.tempo).toLocaleTimeString(
                "pt-BR",
                { timeZone: FUSO }
            )
            : "--:--:--";

        atualizarStatus(
            `BINANCE CONECTADA · ${sucessos}/4 PERÍODOS · ${horario}`,
            sucessos === 4 ? "#16C784" : "#E5A000"
        );

        const motor = document.querySelector(
            ".cards .card:nth-child(3)"
        );

        if (motor) {
            const h2 = motor.querySelector("h2");
            const p = motor.querySelector("p");

            if (h2) h2.textContent = "CONECTADO";
            if (p) p.textContent = "Binance BTC/USDT";
        }

    } catch (erro) {
        console.error("Erro NEXORA:", erro);

        atualizarStatus(
            "ERRO NA CONEXÃO · TENTANDO NOVAMENTE",
            "#EA3943"
        );

    } finally {
        carregando = false;
    }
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
// CANDLES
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
            Math.min(
                12,
                (area.right - area.left) / candles.length * 0.65
            )
        );

        ctx.save();

        let tendenciaAnterior = null;

        candles.forEach((c, i) => {
            const valores = [
                c.abertura,
                c.fechamento,
                c.maxima,
                c.minima
            ];

            if (!valores.every(Number.isFinite)) return;

            const [ab, fe, ma, mi] = valores;

            const x = xs.getPixelForValue(i);

            const cor = fe >= ab ? "#16C784" : "#EA3943";

            const yAb = ys.getPixelForValue(ab);
            const yFe = ys.getPixelForValue(fe);
            const yMa = ys.getPixelForValue(ma);
            const yMi = ys.getPixelForValue(mi);

            if (
                x < area.left - 15 ||
                x > area.right + 15
            ) return;

            ctx.strokeStyle = cor;
            ctx.lineWidth = 1.5;

            ctx.beginPath();
            ctx.moveTo(x, yMa);
            ctx.lineTo(x, yMi);
            ctx.stroke();

            ctx.fillStyle = cor;

            ctx.fillRect(
                x - largura / 2,
                Math.min(yAb, yFe),
                largura,
                Math.max(1, Math.abs(yAb - yFe))
            );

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
// NAVEGAÇÃO DO GRÁFICO
// ==========================================

function configurarNavegacaoGrafico(canvas) {
    canvas.style.cursor = "grab";

    canvas.addEventListener("pointerdown", e => {
        if (e.button !== 0) return;

        arrastandoGrafico = true;
        inicioArraste = e.clientX;

        limiteInicio = graficoNexora.scales.x.min;
        limiteFim = graficoNexora.scales.x.max;

        navegacaoManual = true;

        canvas.style.cursor = "grabbing";

        canvas.setPointerCapture(e.pointerId);
    });

    canvas.addEventListener("pointermove", e => {
        if (!arrastandoGrafico || !graficoNexora) return;

        const escala = graficoNexora.scales.x;

        const quantidade = escala.width;

        if (!quantidade) return;

        const larguraVisivel = limiteFim - limiteInicio;

        const deslocamento =
            (e.clientX - inicioArraste) /
            quantidade * larguraVisivel;

        let inicio = limiteInicio - deslocamento;
        let fim = limiteFim - deslocamento;

        const maximo = configuracao.quantidadeCandles - 1;

        if (inicio < 0) {
            fim -= inicio;
            inicio = 0;
        }

        if (fim > maximo) {
            inicio -= fim - maximo;
            fim = maximo;
        }

        inicio = Math.max(0, inicio);

        graficoNexora.options.scales.x.min = inicio;
        graficoNexora.options.scales.x.max = fim;

        graficoNexora.update("none");
    });

    function finalizarArraste() {
        arrastandoGrafico = false;
        canvas.style.cursor = "grab";
    }

    canvas.addEventListener("pointerup", finalizarArraste);
    canvas.addEventListener("pointercancel", finalizarArraste);

    canvas.addEventListener("wheel", e => {
        if (!graficoNexora) return;

        e.preventDefault();

        const escala = graficoNexora.scales.x;

        let inicio = escala.min;
        let fim = escala.max;

        const centro = escala.getValueForPixel(e.offsetX);

        const fator = e.deltaY < 0 ? 0.8 : 1.25;

        let largura = (fim - inicio) * fator;

        largura = Math.max(10, Math.min(149, largura));

        const proporcao =
            (centro - inicio) / (fim - inicio);

        inicio = centro - largura * proporcao;
        fim = inicio + largura;

        const maximo = configuracao.quantidadeCandles - 1;

        if (inicio < 0) {
            fim -= inicio;
            inicio = 0;
        }

        if (fim > maximo) {
            inicio -= fim - maximo;
            fim = maximo;
        }

        graficoNexora.options.scales.x.min = inicio;
        graficoNexora.options.scales.x.max = fim;

        navegacaoManual = true;

        graficoNexora.update("none");

    }, { passive: false });
}

// ==========================================
// VOLTAR AO PRESENTE
// ==========================================

function voltarAoPresente() {
    if (!graficoNexora) return;

    const quantidade = graficoNexora.data.labels.length;

    navegacaoManual = false;

    graficoNexora.options.scales.x.min =
        Math.max(0, quantidade - 80);

    graficoNexora.options.scales.x.max =
        quantidade - 1;

    graficoNexora.update("none");
}

// ==========================================
// GRÁFICO PRINCIPAL
// ==========================================

function montarGrafico(item) {
    const candles = item?.candles;
    const canvas = $("marketChart");

    if (!canvas || !candles?.length) return;

    if (typeof Chart === "undefined") {
        atualizarStatus("BIBLIOTECA DO GRÁFICO INDISPONÍVEL", "#EA3943");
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

    if (graficoNexora) {
        let inicio = graficoNexora.scales.x.min;
        let fim = graficoNexora.scales.x.max;

        graficoNexora.data.labels = labels;
        graficoNexora.data.datasets[0].data = fechamentos;
        graficoNexora.data.datasets[1].data = medias;

        if (!navegacaoManual) {
            inicio = Math.max(0, candles.length - 80);
            fim = candles.length - 1;
        } else {
            inicio = Math.max(0, Math.min(inicio, candles.length - 2));
            fim = Math.max(inicio + 1, Math.min(fim, candles.length - 1));
        }

        graficoNexora.options.scales.x.min = inicio;
        graficoNexora.options.scales.x.max = fim;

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
                        color: "#FFFFFF"
                    }
                }
            }
        }
    });

    configurarNavegacaoGrafico(canvas);

    // Botão de retorno ao presente
    if (!document.getElementById("nexora-present")) {
        const botao = document.createElement("button");

        botao.id = "nexora-present";
        botao.textContent = "↻ Voltar aos candles recentes";

        botao.style.cssText = `
            padding: 9px 14px;
            margin: 8px 0;
            border: 1px solid #00d6c9;
            border-radius: 7px;
            background: #172638;
            color: #00d6c9;
            cursor: pointer;
            font-weight: bold;
        `;

        botao.onclick = voltarAoPresente;

        canvas.parentElement?.appendChild(botao);
    }
}

// ==========================================
// TENDÊNCIAS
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
        <h3 style="color:${cor}">${t.seta} ${t.direcao}</h3>
        <p>Classificação técnica do período ${periodoAtual}.</p>
        <p>Pontuação técnica: ${t.pontuacao}</p>
        <p>RSI: ${t.rsi}</p>

        <div class="notice">
            Análise educacional baseada em indicadores históricos.
            Não representa previsão garantida nem recomendação operacional.
        </div>
    `;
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

    // Cada período começa mostrando os candles recentes
    navegacaoManual = false;

    atualizarInterface(dadosDashboard.periodos[p]);

    document.querySelectorAll(".nav-link").forEach(a => {
        a.classList.toggle("active", a.dataset.menu === p);
    });
}

// ==========================================
// SELETOR DE PERÍODOS
// ==========================================

function configurarBotoesPeriodo() {
    const titulo = document.querySelector(".panel-title");

    if (!titulo || document.querySelector(".period-selector")) return;

    const seletor = document.createElement("div");

    seletor.className = "period-selector";

    seletor.style.cssText = `
        display:flex;
        gap:7px;
        flex-wrap:wrap;
        margin:12px 0;
    `;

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
// CARTÕES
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
// RELÓGIO BRASÍLIA
// ==========================================

function updateClock() {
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
// INICIALIZAÇÃO
// ==========================================

updateClock();

setInterval(updateClock, 1000);

configurarMenus();
configurarCartoesPeriodo();
configurarBotoesPeriodo();

carregarDashboard();

setInterval(
    carregarDashboard,
    configuracao.intervaloAtualizacao
);
