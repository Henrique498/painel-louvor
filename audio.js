const $ = s => document.querySelector(s);
const HOST = "localhost";

// usa o mesmo token já salvo pelo painel (mesmo site, mesmo navegador)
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

// Palavras muito curtas/comuns que atrapalham o reconhecimento no canto
const STOPWORDS = new Set(["a","o","e","as","os","de","da","do","das","dos","em","no","na","nos","nas","um","uma","que","se","por","pra","para","com","te","me","eu","tu","ele"]);

const norm = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w && !STOPWORDS.has(w));

// Distância de edição (Levenshtein) para tolerar erros de pronúncia no canto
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

let letra = null;            // {id, slides:[{n, texto, palavras}]}
let atual = 0, total = 0;    // slide que está no telão (1-based)
let base = [], parcial = []; // palavras confirmadas e palavras em andamento
let acertos = 0, tentativas = 0;

async function carregarLetra(id){
  letra = {id, slides: []};
  const d = await holy("GetLyrics", {id});
  letra.slides = (d.slides || []).map((s, i) => {
    const p = norm(s.text || "");
    return {n: i + 1, texto: s.text || "", palavras: p};
  });
  base = []; parcial = [];
}

async function atualizar(){
  try{
    const d = await holy("GetCurrentPresentation");
    if(!d || !d.song_id){
      $("#musica").textContent = "Nada no telão"; $("#contagem").textContent = ""; letra = null; return;
    }
    // A API do Holyrics retorna slide_number começando em 0; somamos +1 para alinhar com 1..total
    atual = (typeof d.slide_number === "number" ? d.slide_number + 1 : 1);
    total = d.total_slides;
    $("#musica").textContent = d.name;
    if(!letra || letra.id !== d.song_id) await carregarLetra(d.song_id);
    const dif = letra.slides.length !== total ? ` · a letra tem ${letra.slides.length} slides, a numeração pode não bater` : "";
    $("#contagem").textContent = `Slide ${atual} de ${total}${dif}`;
  }catch(x){
    $("#musica").textContent = "Sem conexão"; $("#contagem").textContent = x.message;
  }
}
setInterval(atualizar, 2000); atualizar();

function sugerir(contar){
  const jan = base.concat(parcial).slice(-8); // janela focada nas últimas 8 palavras relevantes
  if(!letra || !letra.slides.length || jan.length < 2) return;

  let melhor = null, nota = 0;

  for(const s of letra.slides){
    if(!s.palavras.length) continue;

    // Pontua cada palavra ouvida pela melhor correspondência fonética dentro do slide
    let soma = 0;
    for(const w of jan){
      let maxSim = 0;
      for(const alvo of s.palavras){
        const sim = similaridade(w, alvo);
        if(sim > maxSim) maxSim = sim;
        if(maxSim === 1) break;
      }
      // Só considera se tiver pelo menos 72% de semelhança (ex: "galileu" vs "galeleu")
      if(maxSim >= 0.72) soma += maxSim;
    }

    let n = soma / jan.length;

    // Bônus de contexto: favorece o slide atual e o imediatamente seguinte
    if(s.n === atual || s.n === atual + 1) n *= 1.15;

    if(n > nota){ nota = n; melhor = s; }
  }

  if(!melhor || nota < 0.35){
    $("#sugestao").textContent = "Sem certeza"; $("#trecho").textContent = ""; return;
  }

  const pct = Math.min(100, Math.round(nota * 100));
  $("#sugestao").textContent = `Slide ${melhor.n} (${pct}%)`;
  $("#trecho").textContent = melhor.texto.replace(/\s*\n\s*/g, " / ").slice(0, 90);

  if(contar){
    tentativas++; if(melhor.n === atual) acertos++;
    $("#placar").textContent = `Coincidiu com o telão em ${acertos} de ${tentativas} (${Math.round(acertos / tentativas * 100)}%)`;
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
    $("#ouvido").textContent = texto.trim();
    const novas = norm(texto);
    if(final){ base = base.concat(novas).slice(-24); parcial = []; }
    else parcial = novas;
    sugerir(final);
  };
  r.onerror = e => { if(e.error !== "no-speech") $("#ouvido").textContent = `Erro do microfone: ${e.error}`; };
  r.onend = () => { if(ligado) setTimeout(() => { try{ r.start(); }catch{} }, 300); };
  return r;
}

$("#iniciar").onclick = () => {
  if(!SR){ $("#ouvido").textContent = "Este navegador não tem reconhecimento de voz. Use o Chrome."; return; }
  ligado = !ligado;
  $("#iniciar").textContent = ligado ? "Parar escuta" : "Iniciar escuta";
  $("#estadoMic").textContent = ligado ? "Ouvindo" : "Parado";
  if(ligado){ rec = criar(); rec.start(); } else if(rec){ rec.stop(); }
};