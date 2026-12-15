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
let atual = 0, total = 0;    // índice REAL do Holyrics: 0 = Título, 1..N = Letra, total-1 = Vazio final
let base = [], parcial = [];
let ultimaTroca = 0;
let timerFimMusica = null;   // temporizador para ir ao slide vazio no final
let slideSugeridoAtual = null;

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
  // Slide 0 do Holyrics é o título/capa; os slides da letra são 1, 2, 3... N
  letra.slides = (d.slides || []).map((s, i) => {
    const p = norm(s.text || "");
    return {
      n: i + 1, // bate exatamente com o número real do slide no Holyrics (1..N)
      texto: s.text || "",
      palavras: p,
      inicio: p.slice(0, 4),
      fim: p.slice(-4)
    };
  });
  base = []; parcial = [];
}

function autoPassarAtivo(){
  // Procura o checkbox "Passar sozinho" pelo id comum ou qualquer checkbox na área de escuta
  const chk = $("#auto") || $("#passarSozinho") || document.querySelector('input[type="checkbox"]');
  return !!(chk && chk.checked);
}

async function irParaSlide(indiceHolyrics){
  const agora = Date.now();
  if(agora - ultimaTroca < 2500) return; // evita pular 2 slides de uma vez
  if(indiceHolyrics < 0 || indiceHolyrics >= total || indiceHolyrics === atual) return;

  ultimaTroca = agora;
  atual = indiceHolyrics;
  base = []; parcial = [];
  clearTimeout(timerFimMusica);

  const label = atual === 0 ? "Capa (0)" : (atual === total - 1 ? "Fim / Vazio" : `Slide ${atual}`);
  $("#contagem").textContent = `${label} · (${atual + 1} de ${total})`;

  try{
    // Envia o índice exato (0 = título, 1..N = letra, total-1 = último vazio)
    await holy("SetSlide", {slide: indiceHolyrics});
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
    const novoAtual = typeof d.slide_number === "number" ? d.slide_number : 0;
    if(novoAtual !== atual && Date.now() - ultimaTroca > 1500){
      base = []; parcial = [];
      clearTimeout(timerFimMusica);
    }
    atual = novoAtual;
    total = d.total_slides;
    $("#musica").textContent = d.name;
    if(!letra || letra.id !== d.song_id) await carregarLetra(d.song_id);

    const label = atual === 0 ? "Capa (0)" : (atual === total - 1 ? "Fim / Vazio" : `Slide ${atual}`);
    $("#contagem").textContent = `${label} · (${atual + 1} de ${total})`;
  }catch(x){
    $("#musica").textContent = "Sem conexão"; $("#contagem").textContent = x.message;
  }
}
setInterval(atualizar, 1500); atualizar();

function pontuarPalavras(ouvidas, alvo){
  if(!ouvidas.length || !alvo.length) return 0;
  let acertos = 0;
  for(const wAlvo of alvo){
    if(ouvidas.some(w => similaridade(w, wAlvo) >= 0.74)) acertos++;
  }
  return acertos / alvo.length;
}

function sugerir(){
  const jan = base.concat(parcial).slice(-6);
  if(!letra || !letra.slides.length || jan.length < 2) return;

  const ultimoSlideLetra = letra.slides.length; // ex: 7 (sendo 0=capa, 1..7=letra, 8=vazio)
  const slideVazioFinal  = total - 1;           // ex: 8

  // CASO 1: Está no slide 0 (Capa/Título) -> espera o início do Slide 1 da letra
  if(atual === 0){
    const primeiro = letra.slides[0];
    const score = pontuarPalavras(jan, primeiro.inicio);
    if(score >= 0.45){
      slideSugeridoAtual = 1;
      $("#sugestao").textContent = `Slide 1 (${Math.round(score * 100)}%)`;
      if($("#trecho")) $("#trecho").textContent = primeiro.texto.replace(/\s*\n\s*/g, " / ").slice(0, 90);
      if(autoPassarAtivo()) irParaSlide(1);
    }
    return;
  }

  // CASO 2: Está no ÚLTIMO slide da letra (ex: Slide 7) -> vai para o último slide vazio (ex: Slide 8) ao terminar
  if(atual === ultimoSlideLetra && slideVazioFinal > ultimoSlideLetra){
    const ultimoObj = letra.slides[ultimoSlideLetra - 1];
    const scoreFim = pontuarPalavras(jan, ultimoObj.fim);

    if(scoreFim >= 0.5){
      slideSugeridoAtual = slideVazioFinal;
      $("#sugestao").textContent = `Slide vazio final (${Math.round(scoreFim * 100)}%)`;
      if($("#trecho")) $("#trecho").textContent = "[Tela limpa / Fim da música]";

      // Aguarda 2,5 segundos após cantar o final da última frase para limpar a tela suavemente
      if(autoPassarAtivo() && !timerFimMusica){
        timerFimMusica = setTimeout(() => {
          timerFimMusica = null;
          if(atual === ultimoSlideLetra) irParaSlide(slideVazioFinal);
        }, 2500);
      }
    }
    return;
  }

  // CASO 3: Meio da música (Slides 1 até N-1) -> avança quando começar a cantar o próximo slide (atual + 1)
  const proxSlide = letra.slides.find(s => s.n === atual + 1);
  if(!proxSlide) return;

  const scoreProxInicio = pontuarPalavras(jan, proxSlide.inicio);
  if(scoreProxInicio >= 0.5){
    slideSugeridoAtual = proxSlide.n;
    $("#sugestao").textContent = `Slide ${proxSlide.n} (${Math.round(scoreProxInicio * 100)}%)`;
    if($("#trecho")) $("#trecho").textContent = proxSlide.texto.replace(/\s*\n\s*/g, " / ").slice(0, 90);

    if(autoPassarAtivo()){
      irParaSlide(proxSlide.n);
    }
  }
}

// Botão manual "Ir para o slide sugerido" (caso exista na tela)
const btnSugerido = $("#irSugerido") || Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("sugerido"));
if(btnSugerido){
  btnSugerido.onclick = () => {
    if(slideSugeridoAtual !== null) irParaSlide(slideSugeridoAtual);
  };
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
    sugerir();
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