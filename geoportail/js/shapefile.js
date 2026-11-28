// Écriture d'un Shapefile de polygones (.shp .shx .dbf .prj .cpg) emballé dans un .zip, sans dépendance.
// Usage : const blob = makeShapefileZip("nom_fichier", features);   // features = Features GeoJSON (Polygon / MultiPolygon, EPSG:4326)
(function (root) {
  "use strict";
  const enc = new TextEncoder();

  // ---- utilitaires binaires ----
  const crcT = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function concat(arrs) {
    let n = 0; arrs.forEach(a => n += a.length);
    const out = new Uint8Array(n); let o = 0;
    arrs.forEach(a => { out.set(a, o); o += a.length; });
    return out;
  }

  // ---- géométrie : anneaux fermés, extérieurs horaires, trous antihoraires (convention Shapefile) ----
  const area = r => { let s = 0; for (let i = 0; i < r.length - 1; i++) s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return s / 2; };
  function ringsOf(g) {
    if (!g) return [];
    const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    const out = [];
    polys.forEach(p => p.forEach((r, i) => {
      const c = r.map(q => [q[0], q[1]]);
      const f = c[0], l = c[c.length - 1];
      if (f[0] !== l[0] || f[1] !== l[1]) c.push([f[0], f[1]]);
      if (c.length < 4) return;
      const a = area(c);
      if (i === 0 ? a > 0 : a < 0) c.reverse();
      out.push(c);
    }));
    return out;
  }

  // ---- .shp / .shx ----
  function header(lenWords, bb) {
    const dv = new DataView(new ArrayBuffer(100));
    dv.setInt32(0, 9994, false); dv.setInt32(24, lenWords, false);
    dv.setInt32(28, 1000, true); dv.setInt32(32, 5, true);
    bb.forEach((v, i) => dv.setFloat64(36 + 8 * i, v, true));
    return new Uint8Array(dv.buffer);
  }
  function buildShp(geoms) {
    const bb = [Infinity, Infinity, -Infinity, -Infinity];
    const recs = [], idx = [];
    let offset = 50;   // en mots de 16 bits (l'en-tête fait 100 octets)
    geoms.forEach((rs, i) => {
      let np = 0; rs.forEach(r => np += r.length);
      const len = 44 + 4 * rs.length + 16 * np;
      const dv = new DataView(new ArrayBuffer(8 + len));
      const rb = [Infinity, Infinity, -Infinity, -Infinity];
      rs.forEach(r => r.forEach(q => {
        rb[0] = Math.min(rb[0], q[0]); rb[1] = Math.min(rb[1], q[1]); rb[2] = Math.max(rb[2], q[0]); rb[3] = Math.max(rb[3], q[1]);
      }));
      bb[0] = Math.min(bb[0], rb[0]); bb[1] = Math.min(bb[1], rb[1]); bb[2] = Math.max(bb[2], rb[2]); bb[3] = Math.max(bb[3], rb[3]);
      dv.setInt32(0, i + 1, false); dv.setInt32(4, len / 2, false);
      dv.setInt32(8, 5, true);
      rb.forEach((v, k) => dv.setFloat64(12 + 8 * k, v, true));
      dv.setInt32(44, rs.length, true); dv.setInt32(48, np, true);
      let o = 52, start = 0;
      rs.forEach(r => { dv.setInt32(o, start, true); o += 4; start += r.length; });
      rs.forEach(r => r.forEach(q => { dv.setFloat64(o, q[0], true); dv.setFloat64(o + 8, q[1], true); o += 16; }));
      recs.push(new Uint8Array(dv.buffer));
      idx.push([offset, len / 2]);
      offset += (8 + len) / 2;
    });
    const shx = new DataView(new ArrayBuffer(8 * idx.length));
    idx.forEach(([off, len], i) => { shx.setInt32(8 * i, off, false); shx.setInt32(8 * i + 4, len, false); });
    return {
      shp: concat([header(offset, bb), ...recs]),
      shx: concat([header(50 + 4 * idx.length, bb), new Uint8Array(shx.buffer)])
    };
  }

  // ---- .dbf ----
  function cut(s, max) {   // tronque à `max` octets UTF-8 sans couper un caractère
    let b = enc.encode(s);
    if (b.length <= max) return b;
    let n = max; while (n > 0 && (b[n] & 0xC0) === 0x80) n--;
    return b.slice(0, n);
  }
  function buildDbf(rows) {
    const keys = Object.keys(rows[0]);
    const used = new Set();
    const fields = keys.map(k => {
      let name = k.toUpperCase().normalize("NFD").replace(/[^A-Z0-9_]/g, "_").slice(0, 10) || "CHAMP";
      for (let i = 2; used.has(name); i++) name = name.slice(0, 10 - String(i).length) + i;
      used.add(name);
      const vals = rows.map(r => r[k]);
      const numeric = vals.every(v => v === null || v === undefined || (typeof v === "number" && isFinite(v))) && vals.some(v => typeof v === "number");
      if (numeric) return {key: k, name, type: "N", len: 18, dec: vals.every(v => v === null || v === undefined || Number.isInteger(v)) ? 0 : 6};
      const len = Math.min(254, Math.max(1, ...vals.map(v => v === null || v === undefined ? 0 : enc.encode(String(v)).length)));
      return {key: k, name, type: "C", len, dec: 0};
    });
    const recLen = 1 + fields.reduce((a, f) => a + f.len, 0);
    const hdrLen = 32 + 32 * fields.length + 1;
    const out = new Uint8Array(hdrLen + recLen * rows.length + 1);
    const dv = new DataView(out.buffer);
    const d = new Date();
    out[0] = 3; out[1] = d.getFullYear() - 1900; out[2] = d.getMonth() + 1; out[3] = d.getDate();
    dv.setUint32(4, rows.length, true); dv.setUint16(8, hdrLen, true); dv.setUint16(10, recLen, true);
    fields.forEach((f, i) => {
      const o = 32 + 32 * i;
      out.set(enc.encode(f.name), o);
      out[o + 11] = f.type.charCodeAt(0); out[o + 16] = f.len; out[o + 17] = f.dec;
    });
    out[hdrLen - 1] = 0x0D;
    let o = hdrLen;
    rows.forEach(r => {
      out[o++] = 0x20;
      fields.forEach(f => {
        const v = r[f.key];
        let b;
        if (v === null || v === undefined) b = new Uint8Array(0);
        else if (f.type === "N") { const s = Number(v).toFixed(f.dec); b = enc.encode(s.length > f.len ? s.slice(0, f.len) : s.padStart(f.len, " ")); }
        else b = cut(String(v), f.len);
        out.fill(0x20, o, o + f.len);   // espaces = valeur vide
        out.set(b, o);
        o += f.len;
      });
    });
    out[o] = 0x1A;
    return out;
  }

  // ---- zip (sans compression) ----
  function zip(files) {
    const parts = [], central = [];
    let offset = 0;
    const d = new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    files.forEach(([name, data]) => {
      const nb = enc.encode(name), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(10, time, true); lh.setUint16(12, date, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, nb.length, true);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(12, time, true); ch.setUint16(14, date, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, nb.length, true); ch.setUint32(42, offset, true);
      parts.push(new Uint8Array(lh.buffer), nb, data);
      central.push(new Uint8Array(ch.buffer), nb);
      offset += 30 + nb.length + data.length;
    });
    const cd = concat(central);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cd.length, true); end.setUint32(16, offset, true);
    return concat([...parts, cd, new Uint8Array(end.buffer)]);
  }

  const PRJ = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

  function buildZip(baseName, features) {
    const items = features.map(f => ({rings: ringsOf(f.geometry), props: f.properties || {}})).filter(x => x.rings.length);
    if (!items.length) return null;
    const name = String(baseName).replace(/[^A-Za-z0-9_-]/g, "_") || "couche";
    const {shp, shx} = buildShp(items.map(x => x.rings));
    return zip([
      [name + ".shp", shp], [name + ".shx", shx], [name + ".dbf", buildDbf(items.map(x => x.props))],
      [name + ".prj", enc.encode(PRJ)], [name + ".cpg", enc.encode("UTF-8")]
    ]);
  }

  root.makeShapefileZip = (baseName, features) => {
    const bytes = buildZip(baseName, features);
    return bytes ? new Blob([bytes], {type: "application/zip"}) : null;
  };
  root._buildShapefileZip = buildZip;   // pour les tests
})(typeof window !== "undefined" ? window : globalThis);
