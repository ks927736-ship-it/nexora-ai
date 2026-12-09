
// ==========================================
// NEXORA AI - MULTI ASSET ENGINE
// BINANCE REALTIME + EXNOVA ADAPTER
// ==========================================

const periodos = ["5M", "15M", "1H", "1D"];

const ativos = [
    { simbolo: "BTCUSDT", nome: "BTC/USDT" },
    { simbolo: "ETHUSDT", nome: "ETH/USDT" },
    { simbolo: "SOLUSDT", nome: "SOL/USDT" },
    { simbolo: "XRPUSDT", nome: "XRP/USDT" },
    { simbolo: "BNBUSDT", nome: "BNB/USDT" }
];

const configuracao = {
    quantidadeCandles: 150,
    api: "https://api.binance.com/api/v3/klines",
    websocket: "wss://stream.binance.com:9443/stream?streams=",
    espacoFuturo: 24,

    exnova: {
        // Não atribuir o active_id 76 ao BTC:
        // essa correspondência ainda não foi validada.
        activeIds: {},
        periodosPorSize: {}
    }
};

const intervalosBinance = {
    "5M": "5m",
    "15M": "15m",
    "1H": "1h",
    "1D": "1d"
};

const $ = id => document.getElementById(id);
const FUSO = "America/Sao_Paulo";

let ativoAtual = "BTCUSDT";
let periodoAtual = "5M";

let dadosDashboard = {};
let dadosBrutos = {};
let dadosExnova = {};

let graficoNexora = null;
let secaoHistorico = null;
let conexaoWS = null;
let reconexaoTimer = null;
let intervaloReconexao = 2000;
let carregando = false;
let fonteAtual = "BINANCE";

// ==========================================
// INICIALIZAÇÃO DOS ATIVOS
// ==========================================

ativos.forEach(ativo => {
    dadosDashboard[ativo.simbolo] = { periodos: {} };
    dadosBrutos[ativo.simbolo] = {};
    dadosExnova[ativo.simbolo] = {};
});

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

function atualizarRelogio() {
    const clock = $("clock");

    if (clock) {
        clock.textContent = new Date().toLocaleTimeString(
            "pt-BR",
            { timeZone: FUSO, hour12: false }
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

        return 100 - (100 / (1 + mediaGanhos / mediaPerdas));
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
            superior: media + 2 * desvio,
            media
        };
    });
}

// ==========================================
// SINAIS EXPERIMENTAIS
// ==========================================

function calcularSinais(candles) {
    return candles.map(c => {
        if (
            c.mm9 == null ||
            c.mm20 == null ||
            c.mm50 == null ||
            c.mm72 == null ||
            c.rsi == null
        ) return null;

        let compra = 0;
        let venda = 0;

        if (c.mm9 > c.mm20) compra += 2;
        if (c.mm9 < c.mm20) venda += 2;

        if (c.mm20 > c.mm50) compra++;
        if (c.mm20 < c.mm50) venda++;

        if (c.mm50 > c.mm72) compra++;
        if (c.mm50 < c.mm72) venda++;

        if (c.fechamento > c.mm20) compra++;
        if (c.fechamento < c.mm20) venda++;

        if (c.rsi > 50 && c.rsi < 75) compra++;
        if (c.rsi < 50 && c.rsi > 25) venda++;

        if (c.banda_inferior != null &&
            c.fechamento > c.banda_inferior) compra++;

        if (c.banda_superior != null &&
            c.fechamento < c.banda_superior) venda++;

        if (c.fechamento > c.abertura) compra++;
        if (c.fechamento < c.abertura) venda++;

        if (compra >= 4 && compra > venda) return "COMPRA";
        if (venda >= 4 && venda > compra) return "VENDA";

        return null;
    });
}

// ==========================================
// TENDÊNCIA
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

    const ultimo = candles.at(-1);

    const mm20 = medias.mm20.at(-1);
    const mm50 = medias.mm50.at(-1);
    const mm9 = medias.mm9.at(-1);
    const mm72 = medias.mm72.at(-1);

    const ultimoRSI = rsi.at(-1);

    let pontos = 0;

    if (mm20 != null) pontos += ultimo.fechamento > mm20 ? 1 : -1;
    if (mm50 != null) pontos += ultimo.fechamento > mm50 ? 1 : -1;

    if (mm9 != null && mm20 != null) {
        pontos += mm9 > mm20 ? 1 : -1;
    }

    if (mm50 != null && mm72 != null) {
        pontos += mm50 > mm72 ? 1 : -1;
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
        pontuacao: `${pontos}/4`,
        rsi: ultimoRSI != null ? ultimoRSI.toFixed(2) : "N/D"
    };
}

// ==========================================
// PROJEÇÃO MATEMÁTICA
// ==========================================

function calcularProjecao(candles) {
    const quantidade = Math.min(12, candles.length);

    if (quantidade < 5) return null;

    const valores = candles.slice(-quantidade)
        .map(c => c.fechamento);

    const n = valores.length;
    const mediaX = (n - 1) / 2;
    const mediaY = valores.reduce((a, b) => a + b, 0) / n;

    let numerador = 0;
    let denominador = 0;

    valores.forEach((valor, i) => {
        numerador += (i - mediaX) * (valor - mediaY);
        denominador += Math.pow(i - mediaX, 2);
    });

    if (!denominador) return null;

    const inclinacao = numerador / denominador;
    const ultimo = valores.at(-1);

    const variacao = (inclinacao * 6) / ultimo * 100;

    const direcao =
        variacao > 0.015 ? "ALTA" :
        variacao < -0.015 ? "BAIXA" :
        "LATERAL";

    const previsao = [];

    for (let i = 1; i <= 6; i++) {
        previsao.push(ultimo + inclinacao * i);
    }

    return {
        direcao,
        variacao,
        valores: previsao,
        precoFinal: previsao.at(-1)
    };
}

// ==========================================
// PROCESSAR CANDLES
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

    const mm9 = calcularMedia(fechamentos, 9);
    const mm20 = calcularMedia(fechamentos, 20);
    const mm50 = calcularMedia(fechamentos, 50);
    const mm72 = calcularMedia(fechamentos, 72);
    const rsi = calcularRSI(fechamentos);
    const bollinger = calcularBollinger(fechamentos);

    candles.forEach((c, i) => {
        c.mm9 = mm9[i];
        c.mm20 = mm20[i];
        c.mm50 = mm50[i];
        c.mm72 = mm72[i];
        c.rsi = rsi[i];

        c.banda_inferior = bollinger[i]?.inferior ?? null;
        c.banda_superior = bollinger[i]?.superior ?? null;
    });

    const sinais = calcularSinais(candles);

    candles.forEach((c, i) => c.sinal = sinais[i]);

    const tendencia = analisarMercado(
        candles,
        { mm9, mm20, mm50, mm72 },
        rsi
    );

    const ultimo = candles.at(-1);

    return {
        candles,
        sinais,
        tendencia,
        projecao: calcularProjecao(candles),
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
// BINANCE - HISTÓRICO
// ==========================================

async function buscarPeriodo(simbolo, periodo) {
    const url = new URL(configuracao.api);

    url.searchParams.set("symbol", simbolo);
    url.searchParams.set("interval", intervalosBinance[periodo]);
    url.searchParams.set("limit", configuracao.quantidadeCandles);

    const resposta = await fetch(url.toString(), {
        cache: "no-store"
    });

    if (!resposta.ok) {
        throw new Error(`${simbolo} ${periodo}: HTTP ${resposta.status}`);
    }

    const dados = await resposta.json();

    if (!Array.isArray(dados) || !dados.length) {
        throw new Error(`Sem dados: ${simbolo} ${periodo}`);
    }

    dadosBrutos[simbolo][periodo] = dados;

    return processarCandles(dados);
}

// ==========================================
// CARREGAR ATIVOS
// ==========================================

async function carregarAtivo(simbolo) {
    const resultados = await Promise.allSettled(
        periodos.map(p => buscarPeriodo(simbolo, p))
    );

    let sucessos = 0;

    resultados.forEach((resultado, i) => {
        if (resultado.status === "fulfilled") {
            dadosDashboard[simbolo].periodos[periodos[i]] =
                resultado.value;
            sucessos++;
        } else {
            console.error(resultado.reason);
        }
    });

    if (!sucessos) {
        throw new Error(`Não foi possível carregar ${simbolo}`);
    }

    return sucessos;
}

async function carregarDashboard() {
    if (carregando) return;

    carregando = true;

    atualizarStatus("CARREGANDO MERCADOS...", "#E5A000");

    try {
        const resultados = await Promise.allSettled(
            ativos.map(a => carregarAtivo(a.simbolo))
        );

        const sucessos = resultados.filter(
            r => r.status === "fulfilled"
        ).length;

        atualizarTendencias();

        const item =
            dadosDashboard[ativoAtual].periodos[periodoAtual];

        if (item) atualizarInterface(item);

        conectarWebSocket();

        atualizarStatus(
            `BINANCE · ${sucessos}/${ativos.length} ATIVOS CARREGADOS`,
            sucessos === ativos.length ? "#16C784" : "#E5A000"
        );

    } catch (erro) {
        console.error("NEXORA:", erro);
        atualizarStatus("ERRO AO CARREGAR MERCADO", "#EA3943");
    } finally {
        carregando = false;
    }
}

// ==========================================
// BINANCE - WEBSOCKET MULTI-ASSET
// ==========================================

function conectarWebSocket() {
    if (
        conexaoWS &&
        (
            conexaoWS.readyState === WebSocket.OPEN ||
            conexaoWS.readyState === WebSocket.CONNECTING
        )
    ) return;

    const streams = [];

    ativos.forEach(ativo => {
        periodos.forEach(periodo => {
            streams.push(
                `${ativo.simbolo.toLowerCase()}@kline_${intervalosBinance[periodo]}`
            );
        });
    });

    atualizarStatus("CONECTANDO AOS MERCADOS...", "#E5A000");

    conexaoWS = new WebSocket(
        configuracao.websocket + streams.join("/")
    );

    conexaoWS.onopen = () => {
        intervaloReconexao = 2000;

        atualizarStatus(
            "BINANCE MULTI-ASSET · AO VIVO",
            "#16C784"
        );
    };

    conexaoWS.onmessage = evento => {
        try {
            const mensagem = JSON.parse(evento.data);
            const dados = mensagem.data;

            if (!dados?.k) return;

            const k = dados.k;
            const simbolo = k.s;

            const periodo = Object.keys(intervalosBinance).find(
                p => intervalosBinance[p] === k.i
            );

            if (!dadosBrutos[simbolo] || !periodo) return;

            const novoCandle = [
                Number(k.t), k.o, k.h, k.l, k.c, k.v,
                Number(k.T), k.q, Number(k.n), k.V, k.Q, "0"
            ];

            const lista = dadosBrutos[simbolo][periodo];

            if (!lista) return;

            const ultimo = lista.at(-1);

            if (ultimo && Number(ultimo[0]) === Number(k.t)) {
                lista[lista.length - 1] = novoCandle;
            } else {
                lista.push(novoCandle);
            }

            while (lista.length > configuracao.quantidadeCandles) {
                lista.shift();
            }

            dadosDashboard[simbolo].periodos[periodo] =
                processarCandles(lista);

            if (
                simbolo === ativoAtual &&
                periodo === periodoAtual &&
                fonteAtual === "BINANCE"
            ) {
                atualizarInterface(
                    dadosDashboard[simbolo].periodos[periodo]
                );
            }

            atualizarTendencias();

        } catch (erro) {
            console.error("Erro WebSocket:", erro);
        }
    };

    conexaoWS.onerror = erro => {
        console.error("WebSocket:", erro);
    };

    conexaoWS.onclose = () => {
        atualizarStatus("BINANCE DESCONECTADA · RECONECTANDO", "#E5A000");

        clearTimeout(reconexaoTimer);

        reconexaoTimer = setTimeout(
            conectarWebSocket,
            intervaloReconexao
        );

        intervaloReconexao = Math.min(intervaloReconexao * 2, 30000);
    };
}

// ==========================================
// EXNOVA - ADAPTADOR DE MENSAGENS
// ==========================================

// Recebe mensagens do WebSocket Exnova já conectado.
// Não abre uma segunda sessão nem solicita credenciais.
//
// Formato reconhecido:
// {
//   name: "candle-generated",
//   microserviceName: "quotes",
//   msg: {
//     active_id, size, at, from, to,
//     open, close, max, min, volume, bid, ask
//   }
// }

function processarMensagemExnova(entrada) {
    try {
        let evento = entrada;

        if (typeof entrada === "string") {
            evento = JSON.parse(entrada);
        }

        if (evento?.data && typeof evento.data === "string") {
            evento = JSON.parse(evento.data);
        }

        if (evento?.name !== "candle-generated") return;

        if (evento?.microserviceName !== "quotes") return;

        const msg = evento.msg;

        if (!msg) return;

        const simbolo = configuracao.exnova.activeIds[
            String(msg.active_id)
        ];

        if (!simbolo) {
            console.warn(
                "Exnova: active_id ainda sem correspondência:",
                msg.active_id
            );
            return;
        }

        const periodo =
            configuracao.exnova.periodosPorSize[String(msg.size)];

        if (!periodo || !periodos.includes(periodo)) {
            console.warn(
                "Exnova: período ainda não mapeado:",
                msg.size
            );
            return;
        }

        const tempo = Number(msg.from || msg.at);

        const candle = {
            tempo: tempo < 1000000000000 ? tempo * 1000 : tempo,
            abertura: Number(msg.open),
            maxima: Number(msg.max),
            minima: Number(msg.min),
            fechamento: Number(msg.close),
            volume: Number(msg.volume || 0),
            bid: Number(msg.bid),
            ask: Number(msg.ask),
            fonte: "EXNOVA"
        };

        if (
            !Number.isFinite(candle.tempo) ||
            !Number.isFinite(candle.fechamento)
        ) return;

        if (!dadosExnova[simbolo][periodo]) {
            dadosExnova[simbolo][periodo] = [];
        }

        const lista = dadosExnova[simbolo][periodo];
        const ultimo = lista.at(-1);

        if (ultimo && ultimo.tempo === candle.tempo) {
            lista[lista.length - 1] = candle;
        } else {
            lista.push(candle);
        }

        while (lista.length > configuracao.quantidadeCandles) {
            lista.shift();
        }

        // Exibe a cotação recebida sem misturar
        // os preços da Exnova com os da Binance.
        if (simbolo === ativoAtual) {
            atualizarStatus(
                `EXNOVA RECEBENDO · ${ativos.find(a => a.simbolo === simbolo)?.nome}`,
                "#00D6C9"
            );
        }

    } catch (erro) {
        console.error("Erro ao processar Exnova:", erro);
    }
}

// Interface pública para o listener Exnova existente.
window.NEXORA_RECEBER_EXNOVA = processarMensagemExnova;

// ==========================================
// FONTE DOS DADOS
// ==========================================

function obterItemAtual() {
    if (fonteAtual === "EXNOVA") {
        const lista = dadosExnova[ativoAtual]?.[periodoAtual];

        if (!lista?.length) return null;

        // Converte o histórico Exnova para o formato
        // esperado pelos indicadores.
        const bruto = lista.map(c => [
            c.tempo,
            c.abertura,
            c.maxima,
            c.minima,
            c.fechamento,
            c.volume,
            c.tempo,
            0, 0, 0, 0, "0"
        ]);

        return processarCandles(bruto);
    }

    return dadosDashboard[ativoAtual]?.periodos[periodoAtual];
}

// ==========================================
// GRÁFICO - CANDLES E SETAS
// ==========================================

const candlesPlugin = {
    id: "nexoraCandles",

    afterDraw(chart) {
        const item = obterItemAtual();

        if (!item?.candles) return;

        const candles = item.candles;
        const ctx = chart.ctx;
        const xs = chart.scales.x;
        const ys = chart.scales.y;
        const area = chart.chartArea;

        if (!xs || !ys || !area) return;

        const largura = Math.max(
            2,
            Math.min(12, area.width / 80 * 0.65)
        );

        ctx.save();

        candles.forEach((c, i) => {
            const x = xs.getPixelForValue(i);

            if (x < area.left - 15 || x > area.right + 15) return;

            const cor =
                c.fechamento >= c.abertura ? "#16C784" : "#EA3943";

            const yAb = ys.getPixelForValue(c.abertura);
            const yFe = ys.getPixelForValue(c.fechamento);
            const yMa = ys.getPixelForValue(c.maxima);
            const yMi = ys.getPixelForValue(c.minima);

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

            if (c.sinal) {
                const compra = c.sinal === "COMPRA";

                const y = compra
                    ? ys.getPixelForValue(c.minima) + 19
                    : ys.getPixelForValue(c.maxima) - 19;

                ctx.fillStyle = compra ? "#16C784" : "#EA3943";
                ctx.font = "bold 17px Arial";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";

                ctx.fillText(compra ? "▲" : "▼", x, y);
            }
        });

        ctx.restore();
    }
};

// ==========================================
// MONTAR GRÁFICO
// ==========================================

function montarGrafico(item) {
    const candles = item?.candles;
    const canvas = $("marketChart");

    if (!canvas || !candles?.length) return;

    if (typeof Chart === "undefined") {
        atualizarStatus("CHART.JS INDISPONÍVEL", "#EA3943");
        return;
    }

    const n = candles.length;
    const espaco = configuracao.espacoFuturo;

    const labels = candles.map(c =>
        new Date(c.tempo).toLocaleTimeString("pt-BR", {
            timeZone: FUSO,
            hour: "2-digit",
            minute: "2-digit"
        })
    );

    for (let i = 0; i < espaco; i++) labels.push("");

    const fechamentos = candles.map(c => c.fechamento);
    const medias = candles.map(c => c.mm20);

    const projecao = new Array(n + espaco).fill(null);

    projecao[n - 1] = candles.at(-1).fechamento;

    if (item.projecao) {
        item.projecao.valores.forEach((valor, i) => {
            projecao[n + i] = valor;
        });
    }

    const dados = [
        fechamentos.concat(new Array(espaco).fill(null)),
        medias.concat(new Array(espaco).fill(null)),
        projecao
    ];

    if (graficoNexora) {
        graficoNexora.data.labels = labels;

        graficoNexora.data.datasets[0].label =
            ativos.find(a => a.simbolo === ativoAtual)?.nome;

        graficoNexora.data.datasets[0].data = dados[0];
        graficoNexora.data.datasets[1].data = dados[1];
        graficoNexora.data.datasets[2].data = dados[2];

        graficoNexora.options.scales.x.min = Math.max(0, n - 80);
        graficoNexora.options.scales.x.max = n + espaco - 1;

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
                    label: ativos.find(a => a.simbolo === ativoAtual)?.nome,
                    data: dados[0],
                    borderColor: "transparent",
                    pointRadius: 0,
                    borderWidth: 0
                },
                {
                    label: "Média móvel 20",
                    data: dados[1],
                    borderColor: "#F5A623",
                    borderWidth: 1.5,
                    pointRadius: 0,
                    spanGaps: true
                },
                {
                    label: "Projeção matemática",
                    data: dados[2],
                    borderColor: "#00D6C9",
                    borderWidth: 2,
                    borderDash: [6, 5],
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
                    type: "category",
                    offset: false,
                    min: Math.max(0, n - 80),
                    max: n + espaco - 1,
                    ticks: {
                        color: "#9CAABD",
                        maxTicksLimit: 10
                    },
                    grid: { color: "#263447" }
                },
                y: {
                    ticks: { color: "#9CAABD" },
                    grid: { color: "#263447" }
                }
            },

            plugins: {
                legend: {
                    labels: { color: "#FFFFFF" }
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
                        <th>Sinal</th>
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
            c.volume,
            c.sinal || "—"
        ].forEach(v => {
            const td = document.createElement("td");

            td.style.padding = "9px";

            td.textContent = typeof v === "number"
                ? v.toLocaleString("pt-BR", {
                    maximumFractionDigits: 4
                })
                : v ?? "N/D";

            if (v === "COMPRA") td.style.color = "#16C784";
            if (v === "VENDA") td.style.color = "#EA3943";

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
// ANÁLISE NA TELA
// ==========================================

function atualizarAnalise(item) {
    const box = document.querySelectorAll(".bottom .panel")[1];

    if (!box || !item?.tendencia) return;

    const t = item.tendencia;
    const p = item.projecao;

    const cor = t.direcao === "ALTA" ? "#16C784" :
        t.direcao === "BAIXA" ? "#EA3943" : "#E5A000";

    const corProjecao = p?.direcao === "ALTA" ? "#16C784" :
        p?.direcao === "BAIXA" ? "#EA3943" : "#E5A000";

    const ultimoSinal = item.candles.at(-1)?.sinal;

    box.innerHTML = `
        <h2>Análise NEXORA AI</h2>

        <p>Ativo: <strong>${ativoAtual}</strong></p>
        <p>Fonte: <strong>${fonteAtual}</strong></p>

        <h3 style="color:${cor}">
            ${t.seta} TENDÊNCIA ${t.direcao}
        </h3>

        <p>Pontuação dos indicadores: ${t.pontuacao}</p>
        <p>RSI: ${t.rsi}</p>

        <hr style="border-color:#263447">

        <h3 style="color:${corProjecao}">
            PROJEÇÃO: ${p?.direcao || "AGUARDANDO"}
        </h3>

        <p>
            Variação matemática estimada:
            ${p ? p.variacao.toFixed(3) : "N/D"}%
        </p>

        <p>
            Preço projetado:
            ${p ? formatarPreco(p.precoFinal) : "N/D"}
        </p>

        <p>
            Sinal no candle atual:
            <strong style="color:${
                ultimoSinal === "COMPRA" ? "#16C784" :
                ultimoSinal === "VENDA" ? "#EA3943" : "#E5A000"
            }">
                ${ultimoSinal || "SEM SINAL"}
            </strong>
        </p>

        <div class="notice">
            Análises matemáticas experimentais.
            Não representam garantia de resultado.
        </div>
    `;
}

// ==========================================
// TENDÊNCIAS DOS PERÍODOS
// ==========================================

function atualizarTendencias() {
    periodos.forEach(p => {
        const item =
            dadosDashboard[ativoAtual]?.periodos[p];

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
    if (!item) {
        atualizarStatus(
            `AGUARDANDO DADOS ${fonteAtual} · ${ativoAtual}`,
            "#E5A000"
        );
        return;
    }

    montarGrafico(item);
    atualizarIndicadores(item);
    atualizarAnalise(item);
    atualizarHistorico(item);
    atualizarBotoesPeriodo();
    atualizarBotoesAtivo();
}

// ==========================================
// SELEÇÃO DE ATIVO
// ==========================================

function selecionarAtivo(simbolo) {
    if (!ativos.some(a => a.simbolo === simbolo)) return;

    ativoAtual = simbolo;

    atualizarBotoesAtivo();

    if (fonteAtual === "EXNOVA") {
        atualizarInterface(obterItemAtual());
    } else {
        atualizarInterface(
            dadosDashboard[ativoAtual]?.periodos[periodoAtual]
        );
    }

    atualizarTendencias();
}

function configurarBotoesAtivo() {
    const titulo = document.querySelector(".panel-title");

    if (!titulo || $(".nexora-assets")) return;

    const seletor = document.createElement("div");

    seletor.className = "nexora-assets";
    seletor.style.cssText =
        "display:flex;gap:7px;flex-wrap:wrap;margin:12px 0;";

    ativos.forEach(ativo => {
        const botao = document.createElement("button");

        botao.type = "button";
        botao.textContent = ativo.nome;
        botao.dataset.asset = ativo.simbolo;

        botao.style.cssText = `
            padding:9px 13px;
            border-radius:7px;
            border:1px solid #263447;
            background:#172638;
            color:#9CAABD;
            cursor:pointer;
            font-weight:bold;
        `;

        botao.addEventListener("click", () => {
            selecionarAtivo(ativo.simbolo);
        });

        seletor.appendChild(botao);
    });

    titulo.appendChild(seletor);
}

function atualizarBotoesAtivo() {
    document.querySelectorAll("[data-asset]").forEach(botao => {
        const ativo = botao.dataset.asset === ativoAtual;

        botao.style.background = ativo ? "#00d6c9" : "#172638";
        botao.style.color = ativo ? "#071421" : "#9CAABD";
        botao.style.borderColor = ativo ? "#00d6c9" : "#263447";
    });
}

// ==========================================
// SELEÇÃO DE PERÍODO
// ==========================================

function selecionarPeriodo(p) {
    if (!periodos.includes(p)) return;

    periodoAtual = p;

    atualizarInterface(obterItemAtual());
    atualizarBotoesPeriodo();
}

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
// FONTE BINANCE / EXNOVA
// ==========================================

function configurarFonte() {
    const titulo = document.querySelector(".panel-title");

    if (!titulo || $("nexora-source")) return;

    const seletor = document.createElement("select");

    seletor.id = "nexora-source";

    seletor.innerHTML = `
        <option value="BINANCE">BINANCE</option>
        <option value="EXNOVA">EXNOVA</option>
    `;

    seletor.style.cssText = `
        padding:9px;
        margin:8px 0;
        border-radius:7px;
        background:#172638;
        color:#00D6C9;
        border:1px solid #263447;
        font-weight:bold;
    `;

    seletor.addEventListener("change", () => {
        fonteAtual = seletor.value;
        atualizarInterface(obterItemAtual());
    });

    titulo.appendChild(seletor);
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
configurarBotoesAtivo();
configurarFonte();

carregarDashboard();

// ==========================================
// FIM - NEXORA AI MULTI-ASSET
// ==========================================
