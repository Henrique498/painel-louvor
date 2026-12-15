// Etapas, microfone, escala e escuta.
// Usa o que o app.js já define: $, holy, norm, aviso, atualizar, estadoAtual e cfg.

// ---------- etapas ----------
function ir(n){
  document.body.dataset.passo = n;
  document.querySelectorAll(".passo-btn").forEach(b => b.classList.toggle("ativo", +b.dataset.ir === n));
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

// ---------- etapa 2: escala (colar com um toque e lembrar) ----------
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

// ---------- etapa 3: escuta, correção fonética e passagem de slide ----------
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
    let melhor = orig, maxSim = 0.74;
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
    // No Holyrics: Slide 1 = Capa/Título, Slides 2..(N+1) = Letra, Slide (N+2) = Vazio final
    letra = {id, slides: (d.slides || []).map((s, i) => {
      const p = limparPalavras(s.text || "");
      return {
        n: i + 2, // posição real no Holyrics (2 = 1ª estrofe, 3 = 2ª estrofe...)
        texto: s.text || "",
        palavras: p,
        inicio: p.slice(0, 4),
        fim: p.slice(-4)
      };
    })};
    base = []; parcial = []; sug = null;
    clearTimeout(timerFim); timerFim = null;
  }catch{ letra = {id, slides: []}; }
  finally{ carregando = false; }
}
setInterval(garantirLetra, 1000);

function pontuarPalavras(ouvidas, alvo){
  if(!ouvidas.length || !alvo.length) return 0;
  let acertos = 0;
  for(const wAlvo of alvo){
    if(ouvidas.some(w => similaridade(w, wAlvo) >= 0.74)) acertos++;
  }
  return acertos / alvo.length;
}

async function irParaSlide(n){
  if(Date.now() - ultimoSalto < 2500) return;
  ultimoSalto = Date.now();
  base = []; parcial = [];
  clearTimeout(timerFim); timerFim = null;

  try{
    // Tenta ActionGoToIndex (0-based: n - 1); se falhar e for o próximo slide, usa ActionNext
    await holy("ActionGoToIndex", {index: n - 1});
    await atualizar();
  }catch(x){
    if(estadoAtual && n === estadoAtual.slide_number + 1){
      try{ await holy("ActionNext"); await atualizar(); return; }catch{}
    }
    aviso(x.message, "erro");
  }
}

$("#irSugerido").onclick = () => { if(sug) irParaSlide(sug.n); };

function sugerir(){
  const jan = base.concat(parcial).slice(-6);
  if(!letra || !letra.slides.length || !estadoAtual || jan.length < 2) return;

  const atual = estadoAtual.slide_number || 1;
  const total = estadoAtual.total_slides || 0;

  // Limpa o buffer se o operador mudou o slide manualmente no Holyrics
  if(atual !== slideVisto){
    slideVisto = atual;
    base = []; parcial = [];
    clearTimeout(timerFim); timerFim = null;
  }

  const ultimoSlideLetra = letra.slides[letra.slides.length - 1];

  // CASO 1: Está no Slide 1 (Capa/Título) -> detecta o início da 1ª estrofe (Slide 2)
  if(atual === 1){
    const primeiro = letra.slides[0];
    const score = pontuarPalavras(jan, primeiro.inicio);
    if(score >= 0.45){
      sug = {n: primeiro.n, nota: score};
      $("#sugestao").textContent =
        `Sugestão: slide ${primeiro.n} (${Math.round(score * 100)}%) · ${primeiro.texto.replace(/\s*\n\s*/g, " / ").slice(0, 65)}`;
      $("#irSugerido").disabled = false;
      if($("#auto").checked) irParaSlide(primeiro.n);
    }
    return;
  }

  // CASO 2: Está no último slide da letra (ex: Slide 8 de 9) -> vai para o slide vazio final (9 de 9) ao acabar
  if(ultimoSlideLetra && atual === ultimoSlideLetra.n && total > ultimoSlideLetra.n){
    const scoreFim = pontuarPalavras(jan, ultimoSlideLetra.fim);
    if(scoreFim >= 0.5){
      sug = {n: total, nota: scoreFim};
      $("#sugestao").textContent = `Sugestão: slide ${total} (vazio final · ${Math.round(scoreFim * 100)}%)`;
      $("#irSugerido").disabled = false;

      if($("#auto").checked && !timerFim){
        timerFim = setTimeout(() => {
          timerFim = null;
          if(estadoAtual && estadoAtual.slide_number === ultimoSlideLetra.n){
            irParaSlide(total);
          }
        }, 2500); // aguarda 2,5s após a última palavra para limpar a tela
      }
    }
    return;
  }

  // CASO 3: Meio da música -> avança quando o cantor iniciar o próximo slide (atual + 1)
  const prox = letra.slides.find(s => s.n === atual + 1);
  if(!prox) return;

  const scoreProx = pontuarPalavras(jan, prox.inicio);
  if(scoreProx >= 0.5){
    sug = {n: prox.n, nota: scoreProx};
    $("#sugestao").textContent =
      `Sugestão: slide ${prox.n} (${Math.round(scoreProx * 100)}%) · ${prox.texto.replace(/\s*\n\s*/g, " / ").slice(0, 65)}`;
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