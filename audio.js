const $ = s => document.querySelector(s);
const HOST = "localhost";

const cfg = (() => { try{ return JSON.parse(localStorage.getItem("painel-cfg")) || {}; }catch{ return {}; } })();

async function holy(acao, corpo){
  if(!cfg.token) throw new Error("Sem token. Salve a conexão no painel primeiro.");
  let r;
  try{
    r = await fetch(`http://${HOST}:${cfg.porta || 8091}/api/${acao}?token=${encodeURIComponent(cfg.token)}`,
      {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(corpo || {})});
  }catch{ throw new Error("O Holyrics não respondeu."); }
  const j = await r.json().catch(() => ({}));
  if(j.status !== "ok") throw new Error(`${acao}: ${j.error || "erro desconhecido"}`);
  return j.data;
}

const STOPWORDS = new Set(["a","o","e","as","os","de","da","do","das","dos","em","no","na","nos","nas","um","uma","que","se","por","pra","para","com","te","me","eu","tu","ele"]);

const norm = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w && !STOPWORDS.has(w));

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

let letra = null;            // {id, slides:[{n, texto, palavras, inicio, fim}]}
let atual = 0, total = 0;    // slide que está no telão (1-based)
let base = [], parcial = [];
let acertos = 0, tentativas = 0;
let ultimaTroca = 0;         // timestamp para evitar disparo duplo

// Corrige palavras ouvidas usando o vocabulário real da música
function corrigirComLetra(textoOuvido){
  if(!letra || !letra.slides.length) return textoOuvido;
  const vocab = new Set();
  for(const s of letra.slides) for(const p of s.palavras) if(p.length >= 4) vocab.add(p);

  return textoOuvido.split(/\s+/).map(orig => {
    const limpa = orig.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
    if(limpa.length < 4 || vocab.has(limpa)) return orig;
    let melhor = orig, maxSim = 0.74;
    for(const cand of vocab){
      const sim = similaridade(limpa, cand);
      if(sim > maxSim){ maxSim = sim; melhor = cand; }
    }
    return melhor;
  }).join(" ");
}

async function carregarLetra(id){
  letra = {id, slides: []};
  const d = await holy("GetLyrics", {id});
  letra.slides = (d.slides || []).map((s, i) => {
    const p = norm(s.text || "");
    return {
      n: i + 1,
      texto: s.text || "",
      palavras: p,
      inicio: p.slice(0, 4), // primeiras 4 palavras-chave do slide
      fim: p.slice(-4)       // últimas 4 palavras-chave do slide
    };
  });
  base = []; parcial = [];
}

async function irParaSlide(numeroSlide1Based){
  const agora = Date.now();
  if(agora - ultimaTroca < 3000) return; // trava de 3s para não pular 2 slides na mesma frase
  if(numeroSlide1Based < 1 || numeroSlide1Based > total || numeroSlide1Based === atual) return;

  ultimaTroca = agora;
  atual = numeroSlide1Based;
  base = []; parcial = []; // limpa o histórico do slide anterior!
  $("#contagem").textContent = `Slide ${atual} de ${total}`;

  try{
    // A API do Holyrics recebe slide 0-based (por isso - 1)
    await holy("SetSlide", {slide: numeroSlide1Based - 1});
  }catch(e){
    console.error("Erro ao mudar slide:", e);
  }
}

async function atualizar(){
  try{
    const d = await holy("GetCurrentPresentation");
    if(!d || !d.song_id){
      $("#musica").textContent = "Nada no telão"; $("#contagem").textContent = ""; letra = null; return;
    }
    const novoAtual = (typeof d.slide_number === "number" ? d.slide_number + 1 : 1);
    // Se alguém mudou o slide manualmente no Holyrics, limpa o buffer de voz
    if(novoAtual !== atual && Date.now() - ultimaTroca > 1500){
      base = []; parcial = [];
    }
    atual = novoAtual;
    total = d.total_slides;
    $("#musica").textContent = d.name;
    if(!letra || letra.id !== d.song_id) await carregarLetra(d.song_id);
    const dif = letra.slides.length !== total ? ` · a letra tem ${letra.slides.length} slides, a numeração pode não bater` : "";
    $("#contagem").textContent = `Slide ${atual} de ${total}${dif}`;
  }catch(x){
    $("#musica").textContent = "Sem conexão"; $("#contagem").textContent = x.message;
  }
}
setInterval(atualizar, 1500); atualizar();

function pontuarPalavras(ouvidas, alvo){
  if(!ouvidas.length || !alvo.length) return 0;
  let acertosAlvo = 0;
  for(const wAlvo of alvo){
    if(ouvidas.some(w => similaridade(w, wAlvo) >= 0.74)) acertosAlvo++;
  }
  return acertosAlvo / alvo.length;
}

function sugerir(contar){
  const jan = base.concat(parcial).slice(-6); // foca apenas nas últimas 6 palavras faladas
  if(!letra || !letra.slides.length || jan.length < 2) return;

  const slideAtual = letra.slides.find(s => s.n === atual);
  const proxSlide  = letra.slides.find(s => s.n === atual + 1);

  // 1. Verifica se o cantor já entrou no INÍCIO do próximo slide (gatilho principal de transição)
  const scoreProxInicio = proxSlide ? pontuarPalavras(jan, proxSlide.inicio) : 0;
  // 2. Verifica se o cantor está no FINAL do slide atual
  const scoreAtualFim   = slideAtual ? pontuarPalavras(jan, slideAtual.fim) : 0;

  // Se bateu >= 50% do início do próximo slide (ex: 2 de 4 palavras-chave), é hora de passar!
  if(proxSlide && scoreProxInicio >= 0.5){
    $("#sugestao").textContent = `Slide ${proxSlide.n} (${Math.round(scoreProxInicio * 100)}%)`;
    $("#trecho").textContent = proxSlide.texto.replace(/\s*\n\s*/g, " / ").slice(0, 90);

    // Verifica se o checkbox "Passar sozinho" está marcado (ajuste o seletor se necessário)
    const chkAuto = document.querySelector('input[type="checkbox"]');
    if(chkAuto && chkAuto.checked){
      irParaSlide(proxSlide.n);
    }
    return;
  }

  // Caso ainda esteja no slide atual, apenas mostra o status sem pular para refrões distantes
  if(slideAtual && scoreAtualFim >= 0.4){
    $("#sugestao").textContent = `Slide ${slideAtual.n} (finalizando...)`;
    $("#trecho").textContent = slideAtual.texto.replace(/\s*\n\s*/g, " / ").slice(0, 90);
  }else{
    $("#sugestao").textContent = "Ouvindo trecho...";
    $("#trecho").textContent = "";
  }

  if(contar && $("#placar")){
    tentativas++;
    if(scoreAtualFim >= 0.4 || scoreProxInicio >= 0.5) acertos++;
    $("#placar").textContent = `Precisão: ${acertos} de ${tentativas} (${Math.round(acertos / tentativas * 100)}%)`;
  }
}

// ---------- escuta ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, ligado = false;

function criar(){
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

    const novas = norm(corrigido);
    if(final){ base = base.concat(novas).slice(-12); parcial = []; }
    else parcial = novas;
    sugerir(final);
  };
  r.onerror = e => { if(e.error !== "no-speech") $("#ouvido").textContent = `Erro do microfone: ${e.error}`; };
  r.onend = () => { if(ligado) setTimeout(() => { try{ r.start(); }catch{} }, 250); };
  return r;
}

$("#iniciar").onclick = () => {
  if(!SR){ $("#ouvido").textContent = "Este navegador não tem reconhecimento de voz. Use o Chrome."; return; }
  ligado = !ligado;
  $("#iniciar").textContent = ligado ? "Parar escuta" : "Iniciar escuta";
  $("#estadoMic").textContent = ligado ? "Ouvindo" : "Parado";
  if(ligado){ rec = criar(); rec.start(); } else if(rec){ rec.stop(); }
};