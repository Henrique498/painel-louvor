const $ = s => document.querySelector(s);
const HOST = "localhost"; // o painel abre no mesmo PC do Holyrics

// ---------- configuração (fica só neste navegador) ----------
function lerCfg(){
  try{ return JSON.parse(localStorage.getItem("painel-cfg")) || {}; }catch{ return {}; }
}
function salvarCfg(c){
  try{ localStorage.setItem("painel-cfg", JSON.stringify(c)); }catch{}
}
let cfg = lerCfg();

// estado atual da apresentação para controle de fim de slides
let estadoAtual = null;
let ultimaMusica = null;

// ---------- chamada ao Holyrics ----------
async function holy(acao, corpo){
  if(!cfg.token) throw new Error("Falta o token. Abra API Holyrics.");
  let r;
  try{
    r = await fetch(`http://${HOST}:${cfg.porta || 8091}/api/${acao}?token=${encodeURIComponent(cfg.token)}`,
      {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(corpo || {})});
  }catch{
    throw new Error("O Holyrics não respondeu. Confira se ele está aberto e com a API ativa.");
  }
  const j = await r.json().catch(() => ({}));
  if(j.status !== "ok") throw new Error(`${acao}: ${j.error || "erro desconhecido"}`);
  return j.data;
}

// ---------- leitura da escala do LouveApp ----------
const norm = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).join(" ");

function bigramas(s){
  const m = new Map();
  for(let i = 0; i < s.length - 1; i++){ const b = s.slice(i, i + 2); m.set(b, (m.get(b) || 0) + 1); }
  return m;
}
function sim(a, b){
  a = norm(a); b = norm(b);
  if(!a || !b) return 0;
  if(a === b) return 1;
  const A = bigramas(a), B = bigramas(b);
  let inter = 0, ta = 0, tb = 0;
  for(const [k, v] of A){ ta += v; if(B.has(k)) inter += Math.min(v, B.get(k)); }
  for(const v of B.values()) tb += v;
  return ta + tb ? 2 * inter / (ta + tb) : 0;
}

function lerEscala(texto){
  const itens = []; let atual = null;
  for(const linha of texto.split(/\r?\n/)){
    const m = linha.match(/^\s*(\d+)[.)]\s+(.+)$/);
    if(m){
      const corpo = m[2].trim(); let titulo = corpo, artista = "";
      const i = corpo.lastIndexOf(" — ");
      if(i >= 0){ titulo = corpo.slice(0, i); artista = corpo.slice(i + 3); }
      atual = {numero: +m[1], titulo: titulo.trim(), artista: artista.trim(), tom: ""};
      itens.push(atual); continue;
    }
    const t = linha.match(/^\s*tom:\s*(.+)$/i);
    if(t && atual) atual.tom = t[1].trim();
  }
  return itens;
}

function partesDoTitulo(titulo){
  return titulo
    .replace(/\([^)]*\)/g, "")
    .split("/")
    .map(p => p.trim())
    .filter(Boolean);
}

async function buscar(parte, artista){
  let achados = (await holy("SearchLyrics", {text: parte})) || [];

  if(!achados.length){
    const palavras = parte.split(/\s+/).filter(w => w.length > 2);
    if(palavras.length >= 2){
      achados = (await holy("SearchLyrics", {text: palavras.slice(0, 3).join(" ")})) || [];
    }
  }

  const c = achados.map(s => ({
    id: s.id,
    title: s.title || "",
    artist: s.artist || "",
    score: 2 * sim(parte, s.title || "") + (artista ? sim(artista, s.artist || "") : 0)
  }));
  c.sort((a, b) => b.score - a.score);
  return c.slice(0, 4);
}

// ---------- interface ----------
let timer;
function aviso(msg, tipo){
  const el = $("#aviso");
  el.textContent = msg; el.className = tipo; el.style.display = "block";
  clearTimeout(timer); timer = setTimeout(() => el.style.display = "none", 5000);
}

async function atualizar(){
  if(!cfg.token){
    $("#nome").textContent = "Falta configurar";
    $("#slide").textContent = "Clique em API Holyrics e informe o token.";
    $("#fimBox").hidden = true;
    return;
  }
  try{
    const d = await holy("GetCurrentPresentation");
    estadoAtual = d || null;

    if(!d){
      $("#progresso").style.width = "0";
      if(ultimaMusica && ultimaMusica.id){
        $("#liveStatus").textContent = "Apresentação encerrada";
        $("#nome").textContent = `${ultimaMusica.name} (encerrada)`;
        $("#slide").textContent = "Os slides desta música terminaram.";
        $("#fimTexto").textContent = "A música saiu do telão. Deseja abrir do início?";
        $("#voltarInicio").textContent = "↺ Voltar ao 1º slide";
        $("#fimBox").hidden = false;
      }else{
        $("#liveStatus").textContent = "No telão agora";
        $("#nome").textContent = "Nada no telão";
        $("#slide").textContent = "Escolha uma música na escala ou no Holyrics.";
        $("#fimBox").hidden = true;
      }
      return;
    }

    if(d.song_id){
      ultimaMusica = {id: d.song_id, name: d.name};
    }

    const total = d.total_slides || 0;
    const atual = d.slide_number || 0;
    const noFim = total > 0 && atual >= total;

    $("#liveStatus").textContent = noFim ? "Último slide" : "No telão agora";
    $("#nome").textContent = d.name;
    $("#slide").textContent = total > 0 ? `Slide ${atual} de ${total}` : "";
    $("#progresso").style.width = total > 0 ? (atual / total * 100) + "%" : "0";

    if(noFim && (d.song_id || (ultimaMusica && ultimaMusica.id))){
      $("#fimTexto").textContent = "Fim da música — você está no último slide.";
      $("#voltarInicio").textContent = "↺ Voltar ao 1º slide";
      $("#fimBox").hidden = false;
    }else{
      $("#fimBox").hidden = true;
    }
  }catch(x){
    $("#liveStatus").textContent = "Desconectado";
    $("#nome").textContent = "Sem conexão com o Holyrics";
    $("#slide").textContent = x.message;
    $("#fimBox").hidden = true;
  }
}
setInterval(atualizar, 1500); atualizar();

async function acao(nome){
  try{ await holy(nome); await atualizar(); }
  catch(x){ aviso(x.message, "erro"); }
}

$("#proximo").onclick = async () => {
  if(!estadoAtual){
    aviso("Nenhuma música ativa no telão. Use Voltar ao 1º slide ou Projetar.", "erro");
    return;
  }
  const total = estadoAtual.total_slides || 0;
  const atual = estadoAtual.slide_number || 0;
  if(total > 0 && atual >= total){
    aviso("Já está no último slide da música.", "ok");
    return;
  }
  await acao("ActionNext");
};

$("#anterior").onclick = async () => {
  if(!estadoAtual){
    aviso("Nenhuma música ativa no telão.", "erro");
    return;
  }
  if((estadoAtual.slide_number || 1) <= 1){
    aviso("Já está no primeiro slide.", "ok");
    return;
  }
  await acao("ActionPrevious");
};

$("#voltarInicio").onclick = async () => {
  const id = (estadoAtual && estadoAtual.song_id) || (ultimaMusica && ultimaMusica.id);
  if(!id){
    aviso("Não foi possível identificar a música para reiniciar.", "erro");
    return;
  }
  try{
    await holy("ShowLyrics", {id});
    await atualizar();
    aviso("Música reiniciada no 1º slide.", "ok");
  }catch(x){
    aviso(x.message, "erro");
  }
};

// configurações
function mostrarCfg(abrir){
  $("#cfg").hidden = !abrir;
  if(abrir){ $("#token").value = cfg.token || ""; $("#porta").value = cfg.porta || 8091; }
}
$("#abrirCfg").onclick = () => mostrarCfg($("#cfg").hidden);
$("#salvarCfg").onclick = () => {
  cfg = {token: $("#token").value.trim(), porta: +$("#porta").value || 8091};
  salvarCfg(cfg); mostrarCfg(false); aviso("Configuração salva.", "ok"); atualizar();
};
if(!cfg.token) mostrarCfg(true);

// escala
$("#ler").onclick = async () => {
  const botao = $("#ler"); botao.disabled = true; botao.textContent = "Buscando…";
  try{
    const itens = lerEscala($("#texto").value);
    if(!itens.length){ aviso("Não achei músicas numeradas nesse texto.", "erro"); return; }
    for(const it of itens){
      it.partes = [];
      for(const p of partesDoTitulo(it.titulo)){
        it.partes.push({busca: p, candidatos: await buscar(p, it.artista)});
      }
    }
    desenhar(itens);
  }catch(x){ aviso(x.message, "erro"); }
  finally{ botao.disabled = false; botao.textContent = "Ler escala"; }
};

function desenhar(itens){
  const lista = $("#lista"); lista.textContent = "";
  const faltam = [];
  for(const it of itens){
    const box = document.createElement("div"); box.className = "musica";
    const t = document.createElement("div"); t.className = "titulo";
    t.textContent = `${it.numero}. ${it.titulo}`;
    const sub = document.createElement("div"); sub.className = "tom";
    sub.textContent = [it.artista, it.tom && "Tom " + it.tom].filter(Boolean).join(" · ");
    box.append(t, sub);
    for(const p of it.partes){
      if(!p.candidatos.length){
        const v = document.createElement("div"); v.className = "vazio";
        v.textContent = `Não achei "${p.busca}" no Holyrics.`; box.append(v);
        faltam.push({busca: p.busca, artista: it.artista}); continue;
      }
      const linha = document.createElement("div"); linha.className = "parte";
      const sel = document.createElement("select"); sel.className = "escolha";
      for(const c of p.candidatos){
        const o = document.createElement("option"); o.value = c.id;
        o.textContent = `${c.title} (${c.artist})`; sel.append(o);
      }
      const b = document.createElement("button"); b.className = "pequeno"; b.textContent = "Projetar";
      b.onclick = async () => {
        try{ await holy("ShowLyrics", {id: sel.value}); await atualizar(); }
        catch(x){ aviso(x.message, "erro"); }
      };
      linha.append(sel, b); box.append(linha);
    }
    lista.append(box);
  }
  $("#acoes").hidden = false;
  mostrarFaltam(faltam);
}

function mostrarFaltam(faltam){
  const fl = $("#faltamLista"); fl.textContent = "";
  $("#faltam").hidden = faltam.length === 0;
  for(const f of faltam){
    const l = document.createElement("div"); l.className = "parte";
    const s = document.createElement("span"); s.className = "faltam-nome";
    s.textContent = f.artista ? `${f.busca} — ${f.artista}` : f.busca;
    const b = document.createElement("button"); b.className = "pequeno"; b.textContent = "Copiar";
    b.onclick = () => copiar(f.busca, b);
    l.append(s, b); fl.append(l);
  }
}

async function copiar(texto, botao){
  try{ await navigator.clipboard.writeText(texto); }
  catch{
    const t = document.createElement("textarea"); t.value = texto; document.body.append(t);
    t.select(); document.execCommand("copy"); t.remove();
  }
  botao.textContent = "Copiado"; setTimeout(() => botao.textContent = "Copiar", 1500);
}

$("#addtudo").onclick = async () => {
  const ids = [...document.querySelectorAll(".escolha")].map(s => s.value);
  try{
    await holy("AddLyricsToPlaylist", {ids});
    aviso(`${ids.length} músicas adicionadas à playlist.`, "ok");
  }catch(x){ aviso(x.message, "erro"); }
};
