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
ir(passoInicial); // se a página recarregar no meio do culto, volta para a mesma etapa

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
    if(cfg.token) setTimeout(() => $("#ler").click(), 600); // refaz a lista depois de recarregar
  }
}catch{}

// ---------- etapa 3: escuta e sugestão de slide ----------
const pares = p => p.slice(1).map((w, k) => p[k] + " " + w);
let letra = null, carregando = false, base = [], parcial = [], sug = null, ultimoSalto = 0;

async function garantirLetra(){
  const id = estadoAtual && estadoAtual.song_id;
  if(!id || carregando || (letra && letra.id === id)) return;
  carregando = true;
  try{
    const d = await holy("GetLyrics", {id});
    letra = {id, slides: (d.slides || []).map((s, i) => {
      const p = norm(s.text || "").split(" ").filter(Boolean);
      return {n: i + 1, texto: s.text || "", palavras: new Set(p), pares: new Set(pares(p))};
    })};
    base = []; parcial = []; sug = null;
  }catch{ letra = {id, slides: []}; }
  finally{ carregando = false; }
}
setInterval(garantirLetra, 1000);

function sugerir(){
  const jan = base.concat(parcial).slice(-10);
  if(!letra || !letra.slides.length || jan.length < 3) return;
  const jp = pares(jan);
  const notas = letra.slides.map(s => ({s, nota:
    0.4 * jan.filter(w => s.palavras.has(w)).length / jan.length +
    0.6 * (jp.length ? jp.filter(p => s.pares.has(p)).length / jp.length : 0)}));
  const topo = Math.max(...notas.map(x => x.nota));
  if(topo < 0.25){
    sug = null; $("#sugestao").textContent = "Sugestão: sem certeza"; $("#irSugerido").disabled = true; return;
  }
  // refrões repetidos empatam: fica com o primeiro igual ou depois do slide atual
  const empatados = notas.filter(x => x.nota >= topo - 0.02).map(x => x.s);
  const atual = estadoAtual ? estadoAtual.slide_number : 0;
  const escolhido = empatados.find(s => s.n >= atual) || empatados[0];
  sug = {n: escolhido.n, nota: topo};
  $("#sugestao").textContent =
    `Sugestão: slide ${escolhido.n} (${Math.round(topo * 100)}%) · ${escolhido.texto.replace(/\s*\n\s*/g, " / ").slice(0, 70)}`;
  $("#irSugerido").disabled = escolhido.n === atual;
  automatico();
}

async function irParaSlide(n){
  try{ await holy("ActionGoToIndex", {index: n - 1}); await atualizar(); }
  catch(x){ aviso(x.message, "erro"); }
}
$("#irSugerido").onclick = () => { if(sug) irParaSlide(sug.n); };

async function automatico(){
  if(!$("#auto").checked || !sug || !estadoAtual) return;
  const dif = sug.n - estadoAtual.slide_number;
  if(sug.nota < 0.6 || dif === 0 || dif > 3 || dif < -1) return; // saltos grandes ficam só no manual
  if(Date.now() - ultimoSalto < 4000) return;
  ultimoSalto = Date.now();
  await irParaSlide(sug.n);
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
    $("#ouvido").textContent = texto.trim();
    const novas = norm(texto).split(" ").filter(Boolean);
    if(final){ base = base.concat(novas).slice(-30); parcial = []; } else parcial = novas;
    sugerir();
  };
  r.onerror = e => { if(e.error !== "no-speech") $("#ouvido").textContent = `Erro do microfone: ${e.error}`; };
  r.onend = () => { if(ligado) setTimeout(() => { try{ r.start(); }catch{} }, 300); };
  return r;
}

$("#escuta").onclick = () => {
  if(!SR){ $("#ouvido").textContent = "Este navegador não tem reconhecimento de voz. Use o Chrome."; return; }
  if(!ligado && !estadoAtual){ aviso("Projete uma música antes de iniciar a escuta.", "erro"); return; }
  ligado = !ligado;
  $("#escuta").textContent = ligado ? "Parar escuta" : "Iniciar escuta";
  $("#audioEstado").textContent = ligado ? "Ouvindo" : "Parada";
  if(ligado){ rec = criarReconhecimento(); rec.start(); }
  else{ if(rec) rec.stop(); $("#auto").checked = false; } // parar a escuta desliga o automático
};