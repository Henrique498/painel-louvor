// Etapas, microfone, escala e escuta.
// Usa o que o app.js já define: $, holy, norm, aviso, atualizar, estadoAtual e cfg.

// ---------- etapas ----------
function ir(n){
  document.body.dataset.passo = n;
  document.querySelectorAll(".passo-btn").forEach(b => {
    b.classList.toggle("ativo", +b.dataset.ir === n);
    b.classList.toggle("feito", +b.dataset.ir < n);
  });
  try{ sessionStorage.setItem("painel-passo", n); }catch{}
}
document.querySelectorAll("[data-ir]").forEach(b => b.addEventListener("click", () => ir(+b.dataset.ir)));
$("#abrirCfg").addEventListener("click", () => ir(1));
let passoInicial = 1;
try{ passoInicial = +sessionStorage.getItem("painel-passo") || 1; }catch{}
ir(passoInicial);

// ---------- etapa 1: teste do microfone ----------
let micStream = null, ctxAudio = null, rafMic = 0;

function pararMic(){
  cancelAnimationFrame(rafMic);
  if(micStream) micStream.getTracks().forEach(t => t.stop());
  if(ctxAudio) ctxAudio.close();
  micStream = ctxAudio = null;
  $("#medidorBarra").style.width = "0";
  $("#micEstado").textContent = "Desligado";
  $("#testarMic").textContent = "Testar microfone";
}

$("#testarMic").onclick = async () => {
  if(micStream){ pararMic(); return; }
  try{
    micStream = await navigator.mediaDevices.getUserMedia({audio: true});
  }catch{
    $("#micEstado").textContent = "Bloqueado";
    $("#micDica").textContent = "O Chrome bloqueou o microfone. Clique no cadeado da barra de endereço e permita.";
    return;
  }
  ctxAudio = new AudioContext();
  const an = ctxAudio.createAnalyser(); an.fftSize = 512;
  ctxAudio.createMediaStreamSource(micStream).connect(an);
  const dados = new Uint8Array(an.fftSize);
  const trilha = micStream.getAudioTracks()[0];
  $("#micEstado").textContent = "Ouvindo";
  $("#testarMic").textContent = "Parar teste";
  $("#micDica").textContent = `Microfone em uso: ${trilha.label || "padrão"}`;
  const quadro = () => {
    an.getByteTimeDomainData(dados);
    let pico = 0;
    for(const v of dados) pico = Math.max(pico, Math.abs(v - 128));
    $("#medidorBarra").style.width = Math.min(100, pico / 128 * 140) + "%";
    rafMic = requestAnimationFrame(quadro);
  };
  quadro();
};

// ---------- etapa 2: escala ----------
const CH_ESCALA = "painel-escala";
function salvarEscala(){ try{ localStorage.setItem(CH_ESCALA, $("#texto").value); }catch{} }
$("#texto").addEventListener("input", salvarEscala);

$("#colarEscala").onclick = async () => {
  try{ $("#texto").value = await navigator.clipboard.readText(); }
  catch{ aviso("Não consegui ler a área de transferência. Permita no Chrome ou cole à mão.", "erro"); return; }
  salvarEscala();
  $("#ler").click();
};

try{
  const guardada = localStorage.getItem(CH_ESCALA);
  if(guardada){
    $("#texto").value = guardada;
    if(cfg.token) setTimeout(() => $("#ler").click(), 600);
  }
}catch{}

// ---------- etapa 3: escuta e passagem de slide ----------
const STOPWORDS = new Set(["a","o","e","as","os","de","da","do","das","dos","em","no","na","nos","nas","um","uma","que","se","por","pra","para","com","te","me","eu","tu","ele"]);

function limparPalavras(texto){
  return norm(texto).split(" ").filter(w => w && !STOPWORDS.has(w));
}

function similaridade(a, b){
  if(a === b) return 1;
  const la = a.length, lb = b.length;
  if(Math.abs(la - lb) > 3) return 0;
  const dp = Array.from({length: la + 1}, (_, i) => [i]);
  for(let j = 1; j <= lb; j++) dp[0][j] = j;
  for(let i = 1; i <= la; i++){
    for(let j = 1; j <= lb; j++){
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return 1 - dp[la][lb] / Math.max(la, lb);
}

let letra = null, carregando = false, base = [], parcial = [], sug = null;
let ultimoSalto = 0, slideVisto = 0, timerFim = null;

function corrigirComLetra(textoOuvido){
  if(!letra || !letra.slides.length) return textoOuvido;
  const vocab = new Set();
  for(const s of letra.slides) for(const p of s.palavras) if(p.length >= 4) vocab.add(p);

  return textoOuvido.split(/\s+/).map(orig => {
    const limpa = norm(orig);
    if(limpa.length < 4 || vocab.has(limpa)) return orig;
    let melhor = orig, maxSim = 0.75;
    for(const cand of vocab){
      const sim = similaridade(limpa, cand);
      if(sim > maxSim){ maxSim = sim; melhor = cand; }
    }
    return melhor;
  }).join(" ");
}

async function garantirLetra(){
  const id = estadoAtual && estadoAtual.song_id;
  if(!id || carregando || (letra && letra.id === id)) return;
  carregando = true;
  try{
    const d = await holy("GetLyrics", {id});
    const rawSlides = d.slides || [];
    const totalTelao = (estadoAtual && estadoAtual.total_slides) || rawSlides.length;

    // Detecta automaticamente se o Holyrics adicionou slide de capa no início:
    // Se totalTelao === rawSlides.length + 2 (capa + letra + vazio) ou + 1 com capa, offset = 1; senão 0.
    const temCapa = totalTelao >= rawSlides.length + 2;
    const offset = temCapa ? 1 : 0;

    letra = {
      id,
      temCapa,
      slides: rawSlides.map((s, i) => {
        const p = limparPalavras(s.text || "");
        return {
          n: i + 1 + offset, // alinhamento exato com estadoAtual.slide_number (1..total)
          texto: s.text || "",
          palavras: p,
          inicio: p.slice(0, 4),
          fim: p.slice(-4)
        };
      })
    };
    base = []; parcial = []; sug = null;
    clearTimeout(timerFim); timerFim = null;
  }catch{ letra = {id, temCapa: false, slides: []}; }
  finally{ carregando = false; }
}
setInterval(garantirLetra, 1000);

function pontuarPalavras(ouvidas, alvo){
  if(!ouvidas.length || !alvo.length) return 0;
  let acertos = 0;
  for(const wAlvo of alvo){
    if(ouvidas.some(w => similaridade(w, wAlvo) >= 0.75)) acertos++;
  }
  return acertos / alvo.length;
}

function mostrarSugestao(n, nota, texto){
  const el = $("#sugestao"); el.textContent = "";
  const b = document.createElement("b"); b.textContent = `Slide ${n}`;
  const c = document.createElement("span"); c.className = "conf" + (nota >= 0.6 ? " alta" : "");
  c.textContent = Math.round(nota * 100) + "%";
  const t = document.createElement("span"); t.className = "trecho";
  t.textContent = texto.replace(/\s*\n\s*/g, " / ").slice(0, 70);
  el.append(b, c, t);
}

async function irParaSlide(n){
  if(Date.now() - ultimoSalto < 2500) return;
  ultimoSalto = Date.now();
  base = []; parcial = [];
  clearTimeout(timerFim); timerFim = null;

  try{
    const atual = estadoAtual ? estadoAtual.slide_number : 0;
    // Se for exatamente o próximo slide, usa ActionNext (mesmo comando do botão manual que já funciona)
    if(atual > 0 && n === atual + 1){
      await holy("ActionNext");
    }else{
      await holy("ActionGoToIndex", {index: n - 1});
    }
    await atualizar();
  }catch(x){
    aviso(x.message, "erro");
  }
}

$("#irSugerido").onclick = () => { if(sug) irParaSlide(sug.n); };

function sugerir(){
  const jan = base.concat(parcial).slice(-6);
  if(!letra || !letra.slides.length || !estadoAtual || jan.length < 2) return;

  const atual = estadoAtual.slide_number || 1;
  const total = estadoAtual.total_slides || 0;

  if(atual !== slideVisto){
    slideVisto = atual;
    base = []; parcial = [];
    clearTimeout(timerFim); timerFim = null;
  }

  const primeiroSlide = letra.slides[0];
  const ultimoSlideLetra = letra.slides[letra.slides.length - 1];

  // CASO 1: Está na Capa (slide 1 quando temCapa = true) -> vai para o 1º slide da letra (slide 2)
  if(letra.temCapa && atual === 1 && primeiroSlide){
    const score = pontuarPalavras(jan, primeiroSlide.inicio);
    if(score >= 0.5){
      sug = {n: primeiroSlide.n, nota: score};
      mostrarSugestao(primeiroSlide.n, score, primeiroSlide.texto);
      $("#irSugerido").disabled = false;
      if($("#auto").checked) irParaSlide(primeiroSlide.n);
    }
    return;
  }

  // CASO 2: Está no último slide da letra -> se existir slide vazio depois dele, avança após 2,5s
  if(ultimoSlideLetra && atual === ultimoSlideLetra.n && total > ultimoSlideLetra.n){
    const scoreFim = pontuarPalavras(jan, ultimoSlideLetra.fim);
    if(scoreFim >= 0.5){
      sug = {n: total, nota: scoreFim};
      mostrarSugestao(total, scoreFim, "Slide vazio no fim da música");
      $("#irSugerido").disabled = false;

      if($("#auto").checked && !timerFim){
        timerFim = setTimeout(() => {
          timerFim = null;
          if(estadoAtual && estadoAtual.slide_number === ultimoSlideLetra.n){
            irParaSlide(total);
          }
        }, 2500);
      }
    }
    return;
  }

  // CASO 3: Transição normal -> avança quando o cantor iniciar o próximo slide (atual + 1)
  const prox = letra.slides.find(s => s.n === atual + 1);
  if(!prox) return;

  const scoreProx = pontuarPalavras(jan, prox.inicio);
  if(scoreProx >= 0.5){
    sug = {n: prox.n, nota: scoreProx};
    mostrarSugestao(prox.n, scoreProx, prox.texto);
    $("#irSugerido").disabled = false;

    if($("#auto").checked){
      irParaSlide(prox.n);
    }
  }
}

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, ligado = false;

function criarReconhecimento(){
  const r = new SR();
  r.lang = "pt-BR"; r.continuous = true; r.interimResults = true;
  r.onresult = e => {
    let texto = "", final = false;
    for(let i = e.resultIndex; i < e.results.length; i++){
      texto += e.results[i][0].transcript + " ";
      if(e.results[i].isFinal) final = true;
    }
    const corrigido = corrigirComLetra(texto.trim());
    $("#ouvido").textContent = corrigido.split(/\s+/).slice(-10).join(" ");

    const novas = limparPalavras(corrigido);
    if(final){ base = base.concat(novas).slice(-12); parcial = []; }
    else parcial = novas;
    sugerir();
  };
  r.onerror = e => { if(e.error !== "no-speech") $("#ouvido").textContent = `Erro do microfone: ${e.error}`; };
  r.onend = () => { if(ligado) setTimeout(() => { try{ r.start(); }catch{} }, 250); };
  return r;
}

$("#escuta").onclick = () => {
  if(!SR){ $("#ouvido").textContent = "Este navegador não tem reconhecimento de voz. Use o Chrome."; return; }
  if(!ligado && !estadoAtual){ aviso("Projete uma música antes de iniciar a escuta.", "erro"); return; }
  ligado = !ligado;
  $("#escuta").textContent = ligado ? "Parar escuta" : "Iniciar escuta";
  $("#audioEstado").textContent = ligado ? "Ouvindo" : "Parada";
  if(ligado){ rec = criarReconhecimento(); rec.start(); }
  else{ if(rec) rec.stop(); $("#auto").checked = false; clearTimeout(timerFim); timerFim = null; }
};
// ---------- painel ao vivo: contador, marcas de slide e prévia da letra ----------
let tickTotal = -1, tickAtual = -1;

function desenharAoVivo(){
  const e = estadoAtual;
  const status = $("#liveStatus").textContent;
  document.body.classList.toggle("offline", status === "Desconectado");
  document.body.classList.toggle("conectado", !!cfg.token && status !== "Desconectado");
  document.body.classList.toggle("no-ar", !!e);

  const ticks = $("#ticks");
  if(!e){
    $("#contadorAtual").textContent = "–"; $("#contadorTotal").textContent = "–";
    ticks.textContent = ""; tickTotal = -1; tickAtual = -1; $("#previa").hidden = true;
    return;
  }
  const total = e.total_slides || 0, atual = e.slide_number || 0;
  if(total !== tickTotal){
    ticks.textContent = "";
    for(let i = 0; i < total; i++) ticks.append(document.createElement("span"));
    tickTotal = total;
  }
  [...ticks.children].forEach((s, i) => { s.className = i < atual - 1 ? "feito" : i === atual - 1 ? "agora" : ""; });

  $("#contadorAtual").textContent = String(atual).padStart(2, "0");
  $("#contadorTotal").textContent = String(total).padStart(2, "0");
  if(atual !== tickAtual){
    tickAtual = atual;
    const num = $("#contadorAtual");
    num.classList.remove("troca"); void num.offsetWidth; num.classList.add("troca");
  }

  const pronta = letra && letra.id === e.song_id && letra.slides.length;
  $("#previa").hidden = !pronta;
  if(pronta){
    const cur = letra.slides.find(s => s.n === atual), nxt = letra.slides.find(s => s.n === atual + 1);
    $("#previaAtual").textContent = cur ? cur.texto : "Sem letra neste slide";
    $("#previaProximo").textContent = nxt ? nxt.texto : "Fim da música";
  }
}
setInterval(desenharAoVivo, 300);

// ---------- teclado (controle de apresentação também funciona) ----------
document.addEventListener("keydown", ev => {
  if(document.body.dataset.passo !== "3" || ev.repeat) return;
  if(ev.ctrlKey || ev.metaKey || ev.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) return;
  if(ev.key === "ArrowRight" || ev.key === "PageDown"){ ev.preventDefault(); $("#proximo").click(); }
  else if(ev.key === "ArrowLeft" || ev.key === "PageUp"){ ev.preventDefault(); $("#anterior").click(); }
});
