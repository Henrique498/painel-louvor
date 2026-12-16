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

// estado atual da apresentação e fila sequencial da escala
let estadoAtual = null;
let ultimaMusica = null;
let indiceEscala = -1;

// ---------- chamada ao Holyrics ----------
async function holy(acao, corpo){
  if(!cfg.token) throw new Error("Falta o token. Toque em Conexão com o Holyrics.");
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
  for(const linhaBruta of texto.split(/\r?\n/)){
    // Remove caracteres invisíveis comuns ao colar do WhatsApp/LouveApp (ex: \u200B)
    const linha = linhaBruta.replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
    if(!linha) continue;

    // Aceita 1. / 1) / 1- / 1 - / 1 – / 1 — (com ou sem espaço antes do separador)
    const m = linha.match(/^(\d+)\s*[.)-–—]\s*(.+)$/);
    if(m){
      const corpo = m[2].trim(); let titulo = corpo, artista = "";
      const i = corpo.lastIndexOf(" — ");
      if(i >= 0){ titulo = corpo.slice(0, i); artista = corpo.slice(i + 3); }
      atual = {numero: +m[1], titulo: titulo.trim(), artista: artista.trim(), tom: ""};
      itens.push(atual); continue;
    }
    const t = linha.match(/^tom:\s*(.+)$/i);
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

// ---------- controle sequencial da fila da escala ----------
function obterFila(){
  return [...document.querySelectorAll(".escolha")].map(sel => {
    const opt = sel.options[sel.selectedIndex];
    return {
      id: sel.value,
      nome: opt ? opt.textContent : "",
      box: sel.closest(".musica")
    };
  });
}

function atualizarFilaUI(){
  const fila = obterFila();
  const box = $("#filaBox");
  if(!fila.length){
    box.hidden = true;
    return;
  }

  // Destaca na lista a música atual da sequência
  document.querySelectorAll(".musica").forEach(el => el.classList.remove("ativa"));
  if(indiceEscala >= 0 && fila[indiceEscala] && fila[indiceEscala].box){
    fila[indiceEscala].box.classList.add("ativa");
  }

  box.hidden = false;

  // Se ainda não iniciou nenhuma música da escala, prepara a 1ª
  if(indiceEscala < 0){
    $("#filaPosicao").textContent = `Início da escala (1 de ${fila.length})`;
    $("#proximaNome").textContent = fila[0].nome;
    $("#proximaMusica").textContent = "Projetar 1ª música";
    return;
  }

  const proxIdx = indiceEscala + 1;
  if(proxIdx < fila.length){
    $("#filaPosicao").textContent = `Próxima da escala (${proxIdx + 1} de ${fila.length})`;
    $("#proximaNome").textContent = fila[proxIdx].nome;
    $("#proximaMusica").textContent = "Próxima música";
  }else{
    $("#filaPosicao").textContent = `Fim da escala (${fila.length} de ${fila.length})`;
    $("#proximaNome").textContent = "Última música da lista projetada";
    $("#proximaMusica").textContent = "Voltar à 1ª música";
  }
}

async function projetarIndiceEscala(idx){
  const fila = obterFila();
  if(!fila.length){
    aviso("Nenhuma música carregada na escala.", "erro");
    return;
  }
  const alvoIdx = (idx >= 0 && idx < fila.length) ? idx : 0;
  const alvo = fila[alvoIdx];
  try{
    await holy("ShowLyrics", {id: alvo.id});
    indiceEscala = alvoIdx;
    ultimaMusica = {id: alvo.id, name: alvo.nome};
    atualizarFilaUI();
    await atualizar();
    aviso(`Tocando (${alvoIdx + 1}/${fila.length}): ${alvo.nome}`, "ok");
  }catch(x){
    aviso(x.message, "erro");
  }
}

$("#proximaMusica").onclick = async () => {
  const fila = obterFila();
  if(!fila.length) return;
  const proxIdx = indiceEscala < 0 ? 0 : indiceEscala + 1;
  await projetarIndiceEscala(proxIdx < fila.length ? proxIdx : 0);
};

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
    $("#slide").textContent = "Toque em Conexão com o Holyrics e informe o token.";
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
        $("#voltarInicio").textContent = "Voltar ao 1º slide";
        $("#fimBox").hidden = false;
      }else{
        $("#liveStatus").textContent = "No telão agora";
        $("#nome").textContent = "Nada no telão";
        $("#slide").textContent = "Escolha uma música na escala ou no Holyrics.";
        $("#fimBox").hidden = true;
      }
      atualizarFilaUI();
      return;
    }

    if(d.song_id){
      ultimaMusica = {id: d.song_id, name: d.name};
      // acompanha a escala mesmo se a música foi projetada direto no Holyrics
      const i = obterFila().findIndex(f => f.id === d.song_id);
      if(i >= 0) indiceEscala = i;
    }

    const total = d.total_slides || 0;
    const atual = d.slide_number || 0;
    const noFim = total > 0 && atual >= total;

    $("#liveStatus").textContent = noFim ? "Último slide" : "No telão agora";
    $("#nome").textContent = d.name;
    $("#slide").textContent = "";
    $("#progresso").style.width = total > 0 ? (atual / total * 100) + "%" : "0";

    if(noFim && (d.song_id || (ultimaMusica && ultimaMusica.id))){
      $("#fimTexto").textContent = "Fim da música — você está no último slide.";
      $("#voltarInicio").textContent = "Voltar ao 1º slide";
      $("#fimBox").hidden = false;
    }else{
      $("#fimBox").hidden = true;
    }

    atualizarFilaUI();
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
  try{
    const d = await holy("GetCurrentPresentation"); // lê o estado na hora do clique
    if(!d){
      aviso("Nenhuma música ativa no telão. Use Projetar 1ª música ou Voltar ao 1º slide.", "erro");
      return;
    }
    if(d.total_slides > 0 && d.slide_number >= d.total_slides){
      aviso("Já está no último slide da música.", "ok");
      return;
    }
    await acao("ActionNext");
  }catch(x){ aviso(x.message, "erro"); }
};

$("#anterior").onclick = async () => {
  try{
    const d = await holy("GetCurrentPresentation"); // lê o estado na hora do clique
    if(!d){ aviso("Nenhuma música ativa no telão.", "erro"); return; }
    if((d.slide_number || 1) <= 1){ aviso("Já está no primeiro slide.", "ok"); return; }
    await acao("ActionPrevious");
  }catch(x){ aviso(x.message, "erro"); }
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
    indiceEscala = -1;
    desenhar(itens);
    atualizarFilaUI();
  }catch(x){ aviso(x.message, "erro"); }
  finally{ botao.disabled = false; botao.textContent = "Ler escala"; }
};

function desenhar(itens){
  const lista = $("#lista"); lista.textContent = "";
  const faltam = [];
  let ordem = 0;
  for(const it of itens){
    const box = document.createElement("div"); box.className = "musica";
    const t = document.createElement("div"); t.className = "titulo";
    const num = document.createElement("span"); num.className = "num";
    num.textContent = String(it.numero).padStart(2, "0");
    const nome = document.createElement("span"); nome.className = "nome"; nome.textContent = it.titulo;
    t.append(num, nome);
    const sub = document.createElement("div"); sub.className = "tom";
    if(it.artista){ const ar = document.createElement("span"); ar.textContent = it.artista; sub.append(ar); }
    if(it.tom){ const c = document.createElement("span"); c.className = "tom-chip"; c.textContent = "Tom " + it.tom; sub.append(c); }
    box.append(t, sub);
    for(const p of it.partes){
      if(!p.candidatos.length){
        const v = document.createElement("div"); v.className = "vazio";
        v.textContent = `Não achei "${p.busca}" no Holyrics.`; box.append(v);
        faltam.push({busca: p.busca, artista: it.artista}); continue;
      }
      const posAtual = ordem++;
      const linha = document.createElement("div"); linha.className = "parte";
      const sel = document.createElement("select"); sel.className = "escolha";
      sel.onchange = () => atualizarFilaUI();
      for(const c of p.candidatos){
        const o = document.createElement("option"); o.value = c.id;
        o.textContent = `${c.title} (${c.artist})`; sel.append(o);
      }
      const b = document.createElement("button"); b.className = "pequeno"; b.textContent = "Projetar";
      b.onclick = async () => {
        await projetarIndiceEscala(posAtual);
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
    aviso(`${ids.length} músicas adicionadas à playlist.`, "ok"); // só prepara, não projeta
  }catch(x){ aviso(x.message, "erro"); }
};
