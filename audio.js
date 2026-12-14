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

const norm = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).join(" ");
const pares = p => p.slice(1).map((w, k) => p[k] + " " + w);

let letra = null;            // {id, slides:[{n, texto, palavras, pares}]}
let atual = 0, total = 0;    // slide que está no telão
let base = [], parcial = []; // palavras confirmadas e palavras em andamento
let acertos = 0, tentativas = 0;

async function carregarLetra(id){
  letra = {id, slides: []};
  const d = await holy("GetLyrics", {id});
  letra.slides = (d.slides || []).map((s, i) => {
    const p = norm(s.text || "").split(" ").filter(Boolean);
    return {n: i + 1, texto: s.text || "", palavras: new Set(p), pares: new Set(pares(p))};
  });
  base = []; parcial = [];
}

async function atualizar(){
  try{
    const d = await holy("GetCurrentPresentation");
    if(!d || !d.song_id){
      $("#musica").textContent = "Nada no telão"; $("#contagem").textContent = ""; letra = null; return;
    }
    atual = d.slide_number; total = d.total_slides;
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
  const jan = base.concat(parcial).slice(-10);
  if(!letra || !letra.slides.length || jan.length < 3) return;
  const jp = pares(jan);
  let melhor = null, nota = 0;
  for(const s of letra.slides){
    const u = jan.filter(w => s.palavras.has(w)).length / jan.length;
    const b = jp.length ? jp.filter(p => s.pares.has(p)).length / jp.length : 0;
    const n = 0.4 * u + 0.6 * b;
    if(n > nota){ nota = n; melhor = s; }
  }
  if(!melhor || nota < 0.25){
    $("#sugestao").textContent = "Sem certeza"; $("#trecho").textContent = ""; return;
  }
  $("#sugestao").textContent = `Slide ${melhor.n} (${Math.round(nota * 100)}%)`;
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
    const novas = norm(texto).split(" ").filter(Boolean);
    if(final){ base = base.concat(novas).slice(-30); parcial = []; }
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
