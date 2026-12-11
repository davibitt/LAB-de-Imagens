/* Laboratório de Imagens — tudo roda localmente no navegador */
(function () {
  'use strict';
  var C = Common, h = C.h, fmt = C.fmt;

  var MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
  var LABEL = { jpg: 'JPG', png: 'PNG', webp: 'WebP' };
  var MAXPX = 100e6, MAXSIDE = 16384;
  var ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';

  /* ---------- imagens e canvas ---------- */
  async function loadImg(file) {
    var url = URL.createObjectURL(file), img = new Image();
    img.src = url;
    try { await img.decode(); }
    catch (e) { throw new Error('Não foi possível abrir a imagem. O arquivo pode estar corrompido.'); }
    finally { URL.revokeObjectURL(url); }
    return img;
  }
  function makeCanvas(img, w, hh) {
    if (w < 1 || hh < 1 || w > MAXSIDE || hh > MAXSIDE || w * hh > MAXPX) throw new Error('Imagem grande demais para o navegador processar.');
    var c = document.createElement('canvas');
    c.width = w; c.height = hh;
    var g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, w, hh);
    return c;
  }
  function flatten(c) {
    var n = document.createElement('canvas');
    n.width = c.width; n.height = c.height;
    var g = n.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, n.width, n.height); g.drawImage(c, 0, 0);
    return n;
  }
  function hasAlpha(c) {
    var d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (var i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
    return false;
  }
  function encode(c, key, q) {
    return new Promise(function (res, rej) {
      c.toBlob(function (b) {
        if (!b) rej(new Error('Não foi possível gerar a imagem.'));
        else if (b.type !== MIME[key]) rej(new Error('Seu navegador não consegue gerar ' + LABEL[key] + '. Tente outro formato ou outro navegador.'));
        else res(b);
      }, MIME[key], q);
    });
  }

  /* ---------- ferramenta em lote (converter, comprimir, redimensionar, EXIF) ---------- */
  function batchTool(cfg) {
    return function (box, ctx) {
      var items = [], job = null, used = {};
      var opt = cfg.options(refreshMeta);
      var list = h('div', { class: 'rows' });
      var status = h('span', { class: 'status' });
      var runBtn = h('button', { class: 'btn primary', onclick: start }, cfg.action);
      var cancelBtn = h('button', { class: 'btn', hidden: true, onclick: function () { if (job) job.cancelled = true; } }, 'Cancelar');
      var zipBtn = h('button', { class: 'btn', hidden: true, onclick: function () {
        C.zip(results(), cfg.zipName);
      } }, 'Baixar tudo (ZIP)');
      var resetBtn = h('button', { class: 'btn', onclick: ctx.restart }, 'Reiniciar');
      var drop = C.dropzone({ accept: cfg.accept || ACCEPT, multiple: true, hint: cfg.formats, onFiles: add });

      box.append(drop);
      if (opt) box.append(opt.el);
      box.append(list, h('div', { class: 'actions' }, runBtn, cancelBtn, zipBtn, resetBtn, status));

      function results() {
        return items.filter(function (i) { return i.result; }).map(function (i) { return i.result; });
      }
      function setBusy(b) {
        runBtn.disabled = b; cancelBtn.hidden = !b; resetBtn.disabled = b;
        items.forEach(function (i) { i.rm.disabled = b; });
      }

      async function add(files) {
        for (var k = 0; k < files.length; k++) {
          var f = files[k];
          var kind = await C.sniff(f);
          if (!kind || (cfg.kinds || ['jpg', 'png', 'webp']).indexOf(kind) < 0) {
            C.toast('"' + f.name + '": formato não suportado nesta ferramenta (' + cfg.formats + ').', 'err');
            continue;
          }
          var it = { file: f, kind: kind, size: f.size, result: null };
          try { var img = await loadImg(f); it.w = img.naturalWidth; it.h = img.naturalHeight; }
          catch (e) { C.toast('"' + f.name + '": ' + e.message, 'err'); continue; }
          rowFor(it);
          items.push(it);
          list.appendChild(it.row);
          refreshMeta();
        }
      }

      function rowFor(it) {
        it.thumb = h('img', { class: 'th', alt: '' });
        it.thumb.src = C.objUrl(it.file);
        it.after = h('img', { class: 'th', alt: '', hidden: true });
        it.metaEl = h('div', { class: 'meta' });
        it.statEl = h('div', { class: 'status' });
        it.dl = h('button', { class: 'btn sm', hidden: true, onclick: function () { C.download(it.result.blob, it.result.name); } }, 'Baixar');
        it.rm = h('button', { class: 'btn sm', onclick: function () {
          items.splice(items.indexOf(it), 1); it.row.remove(); zipBtn.hidden = results().length < 2;
        } }, 'Remover');
        it.row = h('div', { class: 'row' },
          h('div', { class: 'thumbs' }, it.thumb, it.after),
          h('div', { class: 'grow' }, h('div', { class: 'name' }, it.file.name), it.metaEl, it.statEl),
          h('div', { class: 'rowact' }, it.dl, it.rm));
      }

      function refreshMeta() {
        var o = opt ? opt.get() : {};
        items.forEach(function (it) {
          var t = LABEL[it.kind] + ' · ' + fmt(it.size) + ' · ' + it.w + '×' + it.h;
          if (cfg.preview) t += ' → ' + cfg.preview(it, o);
          it.metaEl.textContent = t;
        });
      }

      function clearResult(it) {
        it.result = null; it.dl.hidden = true; it.after.hidden = true;
        it.statEl.textContent = ''; it.statEl.className = 'status';
      }

      async function start() {
        if (!items.length) { C.toast('Adicione pelo menos uma imagem.', 'err'); return; }
        var o = opt ? opt.get() : {};
        var err = cfg.validate && cfg.validate(o);
        if (err) { C.toast(err, 'err'); return; }
        job = ctx.newJob(); used = {}; setBusy(true); zipBtn.hidden = true;
        items.forEach(clearResult);
        var ok = 0, fail = 0, run = items.slice();
        for (var i = 0; i < run.length; i++) {
          if (job.cancelled) break;
          var it = run[i];
          it.statEl.textContent = 'Processando…';
          status.textContent = 'Processando ' + (i + 1) + ' de ' + run.length + '…';
          await C.tick();
          try {
            var r = await cfg.process(it, o);
            r.name = C.uniqueName(r.name, used);
            it.result = r;
            it.statEl.textContent = r.note;
            it.statEl.className = 'status ' + (r.warn ? 'warn' : 'ok');
            it.dl.hidden = false;
            if (cfg.beforeAfter) { it.after.src = C.objUrl(r.blob); it.after.hidden = false; }
            ok++;
          } catch (e) {
            it.statEl.textContent = e.message || 'Erro ao processar.';
            it.statEl.className = 'status err';
            fail++;
          }
        }
        setBusy(false);
        status.textContent = (job.cancelled ? 'Cancelado. ' : '') + ok + ' concluído(s)' + (fail ? ', ' + fail + ' com erro' : '') + '.';
        zipBtn.hidden = results().length < 2;
      }
    };
  }

  /* ---------- 1.1 Converter ---------- */
  var converter = batchTool({
    action: 'Converter', zipName: 'imagens-convertidas.zip', formats: 'JPG, PNG, WebP',
    options: function (onChange) {
      var fsel = C.select([['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']], 'jpg', upd);
      var q = C.slider(40, 100, 90, '%', onChange);
      var qf = C.field('Qualidade', q.el);
      var note = h('div', { class: 'note' });
      function upd() {
        qf.hidden = fsel.value === 'png';
        note.textContent = {
          jpg: 'JPG não suporta transparência: áreas transparentes ficam com fundo branco.',
          png: 'PNG preserva transparência, mas os arquivos costumam ficar maiores.',
          webp: 'WebP preserva transparência e costuma gerar arquivos menores.'
        }[fsel.value];
        onChange();
      }
      var el = h('div', { class: 'panel' }, h('div', { class: 'fields' }, C.field('Converter para', fsel), qf), note);
      upd();
      return { el: el, get: function () { return { fmt: fsel.value, q: q.get() / 100 }; } };
    },
    process: async function (it, o) {
      var img = await loadImg(it.file), warn = false, extra = '';
      var c = makeCanvas(img, img.naturalWidth, img.naturalHeight);
      if (o.fmt === 'jpg' && it.kind !== 'jpg' && hasAlpha(c)) {
        c = flatten(c); warn = true; extra = ' Transparência não é suportada em JPG: áreas transparentes ficaram brancas.';
      }
      var blob = await encode(c, o.fmt, o.q);
      return { blob: blob, name: C.baseName(it.file.name) + '.' + (o.fmt === 'jpg' ? 'jpg' : o.fmt), warn: warn,
        note: LABEL[it.kind] + ' → ' + LABEL[o.fmt] + ' · ' + fmt(it.size) + ' → ' + fmt(blob.size) + '.' + extra };
    }
  });

  /* ---------- 1.2 Comprimir ---------- */
  var compressor = batchTool({
    action: 'Comprimir', zipName: 'imagens-comprimidas.zip', formats: 'JPG, PNG, WebP', beforeAfter: true,
    options: function (onChange) {
      var q = C.slider(30, 95, 75, '%', onChange);
      var out = C.select([['keep', 'Manter o formato'], ['webp', 'WebP (menor)'], ['jpg', 'JPG']], 'keep', onChange);
      var el = h('div', { class: 'panel' },
        h('div', { class: 'fields' }, C.field('Qualidade', q.el), C.field('Formato de saída', out)),
        h('div', { class: 'note' }, 'Quanto menor a qualidade, menor o arquivo. PNG não tem controle de qualidade: para reduzir mais, escolha WebP ou JPG. Os metadados da foto não são mantidos.'));
      return { el: el, get: function () { return { q: q.get() / 100, out: out.value }; } };
    },
    process: async function (it, o) {
      var outKind = o.out === 'keep' ? it.kind : o.out, warn = false, extra = '';
      var img = await loadImg(it.file);
      var c = makeCanvas(img, img.naturalWidth, img.naturalHeight);
      if (outKind === 'jpg' && it.kind !== 'jpg' && hasAlpha(c)) { c = flatten(c); extra = ' Transparência substituída por fundo branco.'; }
      var blob = await encode(c, outKind, o.q);
      if (outKind === it.kind && blob.size >= it.size) {
        return { blob: it.file, name: it.file.name, warn: true, note: 'Esta imagem já está otimizada: mantivemos o arquivo original (' + fmt(it.size) + ').' };
      }
      var name = C.baseName(it.file.name) + '-comprimida.' + outKind;
      if (blob.size >= it.size) {
        return { blob: blob, name: name, warn: true, note: fmt(it.size) + ' → ' + fmt(blob.size) + ': o arquivo ficou maior (+' + (-C.pct(it.size, blob.size)) + '%). Tente outro formato ou menos qualidade.' + extra };
      }
      return { blob: blob, name: name, warn: !!extra, note: fmt(it.size) + ' → ' + fmt(blob.size) + ' · economia de ' + fmt(it.size - blob.size) + ' (' + C.pct(it.size, blob.size) + '%).' + extra };
    }
  });

  /* ---------- 1.3 Redimensionar ---------- */
  function newDims(it, o) {
    var s;
    if (o.mode === 'pct') {
      s = o.pct / 100;
    } else if (o.mode === 'max') {
      s = Math.min(1, o.mw ? o.mw / it.w : Infinity, o.mh ? o.mh / it.h : Infinity);
    } else if (o.w && o.h) {
      if (!o.lock) return [o.w, o.h];
      s = Math.min(o.w / it.w, o.h / it.h);
    } else if (o.w) {
      if (!o.lock) return [o.w, it.h];
      s = o.w / it.w;
    } else if (o.h) {
      if (!o.lock) return [it.w, o.h];
      s = o.h / it.h;
    } else return null;
    return [Math.max(1, Math.round(it.w * s)), Math.max(1, Math.round(it.h * s))];
  }
  var resizer = batchTool({
    action: 'Redimensionar', zipName: 'imagens-redimensionadas.zip', formats: 'JPG, PNG, WebP',
    options: function (onChange) {
      var mode = 'px';
      var radios = h('div', { class: 'radios' });
      [['px', 'Largura × altura'], ['pct', 'Porcentagem'], ['max', 'Limite máximo']].forEach(function (m) {
        var r = h('input', { type: 'radio', name: 'rmode', value: m[0], checked: m[0] === 'px', onchange: function () { mode = m[0]; show(); onChange(); } });
        radios.appendChild(h('label', { class: 'inline' }, r, m[1]));
      });
      function num(ph) { return h('input', { type: 'number', min: 1, step: 1, placeholder: ph, oninput: onChange }); }
      var w = num('auto'), hh = num('auto'), pctIn = h('input', { type: 'number', min: 1, max: 1000, value: 50, oninput: onChange });
      var mw = num('sem limite'), mh = num('sem limite');
      var lock = h('input', { type: 'checkbox', checked: true, onchange: onChange });
      var gPx = h('div', { class: 'fields' }, C.field('Largura (px)', w), C.field('Altura (px)', hh), h('label', { class: 'inline' }, lock, 'Manter proporção'));
      var gPct = h('div', { class: 'fields' }, C.field('Porcentagem do tamanho original (%)', pctIn));
      var gMax = h('div', { class: 'fields' }, C.field('Largura máxima (px)', mw), C.field('Altura máxima (px)', mh));
      var note = h('div', { class: 'note' });
      function show() {
        gPx.hidden = mode !== 'px'; gPct.hidden = mode !== 'pct'; gMax.hidden = mode !== 'max';
        note.textContent = mode === 'px' ? 'Com a proporção travada e largura + altura preenchidas, a imagem cabe dentro dessa caixa. Deixe um campo vazio para calcular automaticamente.'
          : mode === 'pct' ? 'Reduz ou amplia todas as imagens pela mesma porcentagem.'
          : 'Só reduz imagens maiores que o limite; as menores ficam como estão.';
      }
      show();
      var el = h('div', { class: 'panel' }, radios, h('div', { style: 'margin-top:12px' }, gPx, gPct, gMax), note);
      return { el: el, get: function () {
        return { mode: mode, w: +w.value || 0, h: +hh.value || 0, lock: lock.checked, pct: +pctIn.value || 0, mw: +mw.value || 0, mh: +mh.value || 0 };
      } };
    },
    validate: function (o) {
      if (o.mode === 'px' && !o.w && !o.h) return 'Informe a largura e/ou a altura.';
      if (o.mode === 'pct' && (o.pct < 1 || o.pct > 1000)) return 'Informe uma porcentagem entre 1 e 1000.';
      if (o.mode === 'max' && !o.mw && !o.mh) return 'Informe a largura e/ou a altura máxima.';
      return null;
    },
    preview: function (it, o) {
      var d = newDims(it, o);
      return d ? d[0] + '×' + d[1] : '—';
    },
    process: async function (it, o) {
      var d = newDims(it, o);
      if (!d) throw new Error('Defina as dimensões.');
      var img = await loadImg(it.file);
      var c = makeCanvas(img, d[0], d[1]);
      var blob = await encode(c, it.kind, 0.92);
      return { blob: blob, name: C.baseName(it.file.name) + '-' + d[0] + 'x' + d[1] + '.' + it.kind,
        note: it.w + '×' + it.h + ' → ' + d[0] + '×' + d[1] + ' · ' + fmt(it.size) + ' → ' + fmt(blob.size) + '.' };
    }
  });

  /* ---------- 1.5 Remover metadados ---------- */
  function readExif(b, s, e) {
    var res = { orientation: 1, gps: false, device: false, date: false };
    if (s + 8 > e) return res;
    var le = b[s] === 0x49;
    function u16(o) { return le ? (b[o] | (b[o + 1] << 8)) : ((b[o] << 8) | b[o + 1]); }
    function u32(o) { return (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3])) >>> 0; }
    if (u16(s + 2) !== 42) return res;
    function scan(ifd, top) {
      if (ifd + 2 > e) return;
      var n = u16(ifd);
      for (var i = 0; i < n; i++) {
        var o = ifd + 2 + i * 12;
        if (o + 12 > e) break;
        var tag = u16(o);
        if (top && tag === 0x0112) { var v = u16(o + 8); if (v >= 1 && v <= 8) res.orientation = v; }
        else if (tag === 0x8825) res.gps = true;
        else if (tag === 0x010F || tag === 0x0110) res.device = true;
        else if (tag === 0x0132 || tag === 0x9003 || tag === 0x9004) res.date = true;
        else if (top && tag === 0x8769) scan(s + u32(o + 8), false);
      }
    }
    scan(s + u32(s + 4), true);
    return res;
  }
  function str(b, o, n) { var t = ''; for (var i = 0; i < n && o + i < b.length; i++) t += String.fromCharCode(b[o + i]); return t; }

  function stripJpeg(buf) {
    var b = new Uint8Array(buf);
    if (b[0] !== 0xFF || b[1] !== 0xD8) throw new Error('JPG inválido.');
    var out = [b.subarray(0, 2)], i = 2, removed = {}, info = { orientation: 1, gps: false, device: false, date: false };
    while (i < b.length) {
      if (b[i] !== 0xFF) { out.push(b.subarray(i)); break; }
      var m = b[i + 1];
      while (m === 0xFF) { i++; m = b[i + 1]; }
      if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { out.push(b.subarray(i, i + 2)); i += 2; continue; }
      if (m === 0xD9) { out.push(b.subarray(i, i + 2)); break; }
      if (m === 0xDA) { out.push(b.subarray(i)); break; }
      var len = (b[i + 2] << 8) | b[i + 3];
      if (len < 2 || i + 2 + len > b.length) throw new Error('JPG corrompido.');
      var seg = b.subarray(i, i + 2 + len);
      var drop = m === 0xE1 || (m >= 0xE3 && m <= 0xED) || m === 0xFE;
      if (drop) {
        if (m === 0xE1) {
          if (str(b, i + 4, 6) === 'Exif\0\0') {
            var ex = readExif(b, i + 10, i + 2 + len);
            info.orientation = ex.orientation; info.gps = ex.gps; info.device = ex.device; info.date = ex.date;
            removed.EXIF = 1;
          } else if (str(b, i + 4, 24).indexOf('http://ns.adobe.com') === 0) removed.XMP = 1;
          else removed.outros = 1;
        } else if (m === 0xED) removed['IPTC/Photoshop'] = 1;
        else if (m === 0xFE) removed['comentários'] = 1;
        else removed.outros = 1;
      } else out.push(seg);
      i += 2 + len;
    }
    var keptOrientation = false;
    if (info.orientation > 1) {
      var o = info.orientation;
      var ex2 = new Uint8Array([0xFF, 0xE1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 0x2A, 0, 8, 0, 0, 0,
        1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, o, 0, 0, 0, 0, 0, 0, 0]);
      var at = (out[1] && out[1][0] === 0xFF && out[1][1] === 0xE0) ? 2 : 1;
      out.splice(at, 0, ex2);
      keptOrientation = true;
    }
    var parts = [];
    if (removed.EXIF) {
      var det = [];
      if (info.gps) det.push('localização GPS');
      if (info.device) det.push('modelo do dispositivo');
      if (info.date) det.push('data');
      parts.push('EXIF' + (det.length ? ' (' + det.join(', ') + ')' : ''));
    }
    ['XMP', 'IPTC/Photoshop', 'comentários', 'outros'].forEach(function (k) { if (removed[k]) parts.push(k); });
    return { bytes: new Blob(out), parts: parts, keptOrientation: keptOrientation };
  }

  function stripPng(buf) {
    var b = new Uint8Array(buf), sig = b.subarray(0, 8);
    var out = [sig], i = 8, removed = {};
    var drop = { eXIf: 'EXIF', tEXt: 'textos/XMP', zTXt: 'textos/XMP', iTXt: 'textos/XMP', tIME: 'data de modificação' };
    while (i + 12 <= b.length) {
      var len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
      var type = str(b, i + 4, 4);
      if (i + 12 + len > b.length) throw new Error('PNG corrompido.');
      if (drop[type]) removed[drop[type]] = 1; else out.push(b.subarray(i, i + 12 + len));
      i += 12 + len;
      if (type === 'IEND') break;
    }
    return { bytes: new Blob(out), parts: Object.keys(removed), keptOrientation: false };
  }

  var exifTool = batchTool({
    action: 'Remover metadados', zipName: 'imagens-sem-metadados.zip', formats: 'JPG, PNG', kinds: ['jpg', 'png'],
    accept: 'image/jpeg,image/png,.jpg,.jpeg,.png',
    options: function () {
      return { el: h('div', { class: 'panel' },
        h('div', { class: 'note', style: 'margin:0' }, 'Cria uma cópia nova da imagem, sem os metadados de EXIF, XMP, IPTC e comentários (localização GPS, modelo do dispositivo, data, dados da câmera). A imagem não é recomprimida, então a qualidade é idêntica. O arquivo original não é alterado. Outros tipos de metadado muito específicos podem permanecer; cada resultado mostra exatamente o que foi removido.')),
        get: function () { return {}; } };
    },
    process: async function (it) {
      var buf = await it.file.arrayBuffer();
      var r = it.kind === 'jpg' ? stripJpeg(buf) : stripPng(buf);
      var blob = r.bytes.slice(0, r.bytes.size, MIME[it.kind]);
      await loadImg(blob); // confirma que a cópia abre
      var note = r.parts.length
        ? 'Removidos: ' + r.parts.join(', ') + '.' + (r.keptOrientation ? ' Mantivemos apenas a orientação da foto, para ela não girar.' : '')
        : 'Nenhum metadado encontrado nos tipos suportados: a cópia é idêntica.';
      return { blob: blob, name: C.baseName(it.file.name) + '-sem-metadados.' + it.kind, note: note + ' ' + fmt(it.size) + ' → ' + fmt(blob.size) + '.' };
    }
  });

  /* ---------- 1.4 Imagens em PDF ---------- */
  function imagesToPdf(box, ctx) {
    var items = [], job = null;
    var SIZES = { a4: [595.28, 841.89], letter: [612, 792] };
    var list = h('div', { class: 'rows' });
    var status = h('span', { class: 'status' });
    var out = h('div');
    var pageSel = C.select([['a4', 'A4'], ['letter', 'Carta'], ['auto', 'Ajustar à imagem']], 'a4', sync);
    var orSel = C.select([['auto', 'Automática'], ['portrait', 'Retrato'], ['landscape', 'Paisagem']], 'auto');
    var fitSel = C.select([['fit', 'Ajustar à página'], ['fill', 'Preencher a página (corta as bordas)']], 'fit');
    var orField = C.field('Orientação', orSel), fitField = C.field('Imagem na página', fitSel);
    var note = h('div', { class: 'note' });
    function sync() {
      var auto = pageSel.value === 'auto';
      orField.hidden = auto; fitField.hidden = auto;
      note.textContent = auto ? 'Cada página terá exatamente o tamanho da sua imagem.' : '';
    }
    var runBtn = h('button', { class: 'btn primary', onclick: start }, 'Gerar PDF');
    var cancelBtn = h('button', { class: 'btn', hidden: true, onclick: function () { if (job) job.cancelled = true; } }, 'Cancelar');
    var resetBtn = h('button', { class: 'btn', onclick: ctx.restart }, 'Reiniciar');

    box.append(
      C.dropzone({ accept: ACCEPT, multiple: true, hint: 'JPG, PNG, WebP', onFiles: add }),
      h('div', { class: 'panel' }, h('div', { class: 'fields' }, C.field('Tamanho da página', pageSel), orField, fitField), note),
      list,
      h('div', { class: 'actions' }, runBtn, cancelBtn, resetBtn, status),
      out);
    sync();

    async function add(files) {
      for (var k = 0; k < files.length; k++) {
        var kind = await C.sniff(files[k]);
        if (!kind || kind === 'pdf') { C.toast('"' + files[k].name + '": formato não suportado (JPG, PNG, WebP).', 'err'); continue; }
        var it = { file: files[k], kind: kind };
        try { var img = await loadImg(files[k]); it.w = img.naturalWidth; it.h = img.naturalHeight; }
        catch (e) { C.toast('"' + files[k].name + '": ' + e.message, 'err'); continue; }
        items.push(it);
      }
      render();
    }
    function render() {
      list.innerHTML = '';
      items.forEach(function (it, i) {
        var th = h('img', { class: 'th', alt: '' }); th.src = C.objUrl(it.file);
        list.appendChild(h('div', { class: 'row' },
          h('span', { class: 'num' }, i + 1), th,
          h('div', { class: 'grow' }, h('div', { class: 'name' }, it.file.name), h('div', { class: 'meta' }, LABEL[it.kind] + ' · ' + fmt(it.file.size) + ' · ' + it.w + '×' + it.h)),
          h('div', { class: 'rowact' },
            h('button', { class: 'btn sm', disabled: i === 0, 'aria-label': 'Subir', onclick: function () { C.move(items, i, -1); render(); } }, '↑'),
            h('button', { class: 'btn sm', disabled: i === items.length - 1, 'aria-label': 'Descer', onclick: function () { C.move(items, i, 1); render(); } }, '↓'),
            h('button', { class: 'btn sm', onclick: function () { items.splice(i, 1); render(); } }, 'Remover'))));
      });
    }

    async function start() {
      if (!items.length) { C.toast('Adicione pelo menos uma imagem.', 'err'); return; }
      job = ctx.newJob(); out.innerHTML = ''; runBtn.disabled = true; cancelBtn.hidden = false; resetBtn.disabled = true;
      try {
        var doc = await PDFLib.PDFDocument.create();
        for (var i = 0; i < items.length; i++) {
          if (job.cancelled) throw new Error('Cancelado.');
          status.textContent = 'Processando ' + (i + 1) + ' de ' + items.length + '…'; status.className = 'status';
          await C.tick();
          var it = items[i], img = await loadImg(it.file), pw, ph;
          var auto = pageSel.value === 'auto';
          if (auto) { pw = it.w * 0.75; ph = it.h * 0.75; }
          else {
            var s = SIZES[pageSel.value], land = orSel.value === 'landscape' || (orSel.value === 'auto' && it.w > it.h);
            pw = land ? s[1] : s[0]; ph = land ? s[0] : s[1];
          }
          var sx = 0, sy = 0, sw = it.w, sh = it.h;
          if (!auto && fitSel.value === 'fill') {
            var pr = pw / ph, ir = it.w / it.h;
            if (ir > pr) { sw = Math.round(it.h * pr); sx = Math.round((it.w - sw) / 2); }
            else { sh = Math.round(it.w / pr); sy = Math.round((it.h - sh) / 2); }
          }
          if (sw * sh > MAXPX) throw new Error('Imagem grande demais para o navegador processar.');
          var c = document.createElement('canvas'); c.width = sw; c.height = sh;
          var g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
          g.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
          var key = it.kind === 'jpg' ? 'jpg' : 'png';
          var blob = await encode(c, key, 0.95);
          var bytes = new Uint8Array(await blob.arrayBuffer());
          var emb = key === 'jpg' ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
          var page = doc.addPage([pw, ph]);
          if (auto || fitSel.value === 'fill') page.drawImage(emb, { x: 0, y: 0, width: pw, height: ph });
          else {
            var k = Math.min(pw / sw, ph / sh), dw = sw * k, dh = sh * k;
            page.drawImage(emb, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
          }
        }
        var pdf = new Blob([await doc.save()], { type: 'application/pdf' });
        out.appendChild(C.resultsList([{ name: 'imagens.pdf', blob: pdf, info: items.length + ' página(s)' }]));
        status.textContent = 'PDF gerado.'; status.className = 'status ok';
      } catch (e) {
        status.textContent = e.message || 'Erro ao gerar o PDF.'; status.className = 'status err';
      }
      runBtn.disabled = false; cancelBtn.hidden = true; resetBtn.disabled = false;
    }
  }

  /* ---------- início ---------- */
  Common.init({
    title: 'Laboratório de Imagens',
    subtitle: 'Converta, comprima e ajuste imagens direto no navegador. Sem cadastro, sem anúncios.',
    tools: [
      { id: 'converter', name: 'Converter formato', desc: 'Troque entre JPG, PNG e WebP, com vários arquivos de uma vez.', icon: 'convert', render: converter },
      { id: 'comprimir', name: 'Comprimir imagens', desc: 'Reduza o tamanho dos arquivos e veja quanto economizou.', icon: 'compress', render: compressor },
      { id: 'redimensionar', name: 'Redimensionar', desc: 'Mude largura e altura, use porcentagem ou limite máximo.', icon: 'resize', render: resizer },
      { id: 'imagens-em-pdf', name: 'Imagens em PDF', desc: 'Junte várias imagens em um único PDF, na ordem que quiser.', icon: 'imgpdf', render: imagesToPdf },
      { id: 'remover-metadados', name: 'Remover metadados (EXIF)', desc: 'Apague GPS, dispositivo e data da foto antes de compartilhar.', icon: 'exif', render: exifTool }
    ],
    soon: [
      { name: 'Remover fundo', desc: 'Depende de um modelo de IA que ainda não foi validado para rodar aqui. Quando existir, avisaremos se ele usa a internet.', icon: 'bg' }
    ]
  });
})();
