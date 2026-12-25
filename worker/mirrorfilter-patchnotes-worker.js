export default {
  async fetch(req) {
    const u = new URL(req.url);
    const H = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=900' };
    const j = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: H });
    if (req.method === 'OPTIONS') return new Response(null, { headers: { ...H, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Headers': '*' } });
    const UA = { 'User-Agent': 'Mozilla/5.0 (MirrorFilter patch-notes checker; personal loot-filter tool)', 'Accept-Language': 'en' };
    const dec = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0*39;|&apos;|&rsquo;|&lsquo;/g, "'").replace(/&ldquo;|&rdquo;/g, '"').replace(/&ndash;|&mdash;/g, '-').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
    const toText = h => dec(h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|ul|ol)>/gi, '\n').replace(/<li[^>]*>/gi, '\n• ').replace(/<[^>]+>/g, '')).replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n[ \t]*/g, '\n').replace(/\n{2,}/g, '\n').trim();
    try {
      const src = u.searchParams.get('src');
      if (src) {
        let s; try { s = new URL(src); } catch (_) { return j({ ok: false, error: 'bad src url' }, 400); }
        if (s.protocol !== 'https:' || !/^(www\.)?pathofexile2\.com$/.test(s.hostname)) return j({ ok: false, error: 'src must be a https://pathofexile2.com address' }, 400);
        const r = await fetch(s.toString(), { headers: { ...UA, 'Accept': 'application/json' }, cf: { cacheTtl: 900, cacheEverything: true } });
        if (!r.ok) return j({ ok: false, error: 'source HTTP ' + r.status }, 502);
        const t = await r.text();
        if (t.length > 8e6) return j({ ok: false, error: 'source response too large' }, 502);
        let data; try { data = JSON.parse(t); } catch (_) { return j({ ok: false, error: 'source did not return JSON' }, 502); }
        return j({ ok: true, json: data });
      }
      const tid = u.searchParams.get('thread');
      if (tid) {
        if (!/^\d{5,9}$/.test(tid)) return j({ ok: false, error: 'bad thread id' }, 400);
        const r = await fetch('https://www.pathofexile.com/forum/view-thread/' + tid, { headers: { ...UA, 'Accept': 'text/html' }, cf: { cacheTtl: 900, cacheEverything: true } });
        if (!r.ok) return j({ ok: false, error: 'forum HTTP ' + r.status }, 502);
        return j({ ok: true, id: tid, text: toText(await r.text()).slice(0, 300000) });
      }
      const r = await fetch('https://www.pathofexile.com/forum/view-forum/2212', { headers: { ...UA, 'Accept': 'text/html' }, cf: { cacheTtl: 900, cacheEverything: true } });
      if (!r.ok) return j({ ok: false, error: 'forum HTTP ' + r.status }, 502);
      const h = await r.text(), seen = new Set(), threads = [];
      const re = /href="(?:https?:\/\/[a-z.]*pathofexile\.com)?\/forum\/view-thread\/(\d+)"[^>]*>([^<]{3,200})<\/a>/g;
      let m;
      while ((m = re.exec(h))) {
        const id = m[1], t = dec(m[2]).trim();
        if (seen.has(id) || !/patch notes|hotfix|content update/i.test(t)) continue;
        seen.add(id);
        threads.push({ id, title: t, url: 'https://www.pathofexile.com/forum/view-thread/' + id });
      }
      threads.sort((a, b) => b.id - a.id);
      return j({ ok: true, threads: threads.slice(0, 20) });
    } catch (e) {
      return j({ ok: false, error: String(e && e.message || e) }, 500);
    }
  }
};
