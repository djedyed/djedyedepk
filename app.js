// DJ Eddie Ed — public EPK
// Renders instantly from content.json, then refreshes from Supabase (the live
// back office) when it is reachable. Booking inquiries go straight to Supabase.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let supabase = null;

// TRIBER is DJ Eddie Ed's own mix player, on the same Supabase project as this site.
const TRIBER_URL = 'https://djedyed.github.io/triber/';
const triberMixUrl = (id) => `${TRIBER_URL}?mix=${encodeURIComponent(id)}`;
let triber = null; // TRIBER's mixes, newest first, once loaded
async function getClient() {
  if (supabase) return supabase;
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/+esm');
  supabase = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
  return supabase;
}

// Only ever link out to http(s) addresses.
function safeUrl(url) {
  try {
    const u = new URL(url, location.href);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) node.append(c);
  return node;
}

function link(label, url) {
  const href = safeUrl(url);
  if (!href) return document.createTextNode(label);
  return el('a', { href, target: '_blank', rel: 'noopener', text: label });
}

const PROOF_LABEL = {
  third_party: 'Third-party record',
  artist_published: 'Artist-published',
  artist_stated: 'Artist-stated',
};

function render(data) {
  const p = data.profile || {};

  // simple text bindings
  for (const node of $$('[data-bind]')) {
    const key = node.dataset.bind;
    if (key === 'full_bio') {
      node.replaceChildren(...String(p.full_bio || '').split(/\n\s*\n/).filter(Boolean).map((t) => el('p', { text: t })));
    } else if (key === 'aka') {
      if (p.aka) node.textContent = `aka ${p.aka}`;
    } else if (key === 'generated_at') {
      const d = data.generated_at ? new Date(data.generated_at) : null;
      if (d && !isNaN(d)) node.textContent = d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    } else if (p[key]) {
      node.textContent = p[key];
    }
  }

  const links = data.links || [];
  const mixcloud = links.find((l) => l.kind === 'social' && /mixcloud\.com/.test(l.url));
  const booking = p.booking_url || links.find((l) => l.kind === 'booking')?.url;
  for (const a of $$('[data-bind-href]')) {
    const want = a.dataset.bindHref === 'mixcloud' ? mixcloud?.url : booking;
    const href = want && safeUrl(want);
    if (href) a.href = href;
  }

  // booking email (set in the back office); the page keeps its built-in address if none is set
  const mail = String(p.booking_email || '').trim();
  if (/^[^@\s<>"']+@[^@\s<>"']+\.[^@\s<>"']+$/.test(mail)) {
    for (const a of $$('[data-bind-mailto]')) {
      a.href = `mailto:${mail}`;
      a.textContent = `Email ${mail}`;
    }
  }

  // booking phone (set in the back office); the page keeps its built-in number if none is set
  const phone = String(p.booking_phone || '').trim();
  const dial = phone.replace(/[^\d+]/g, '');
  if (/^\+?\d{7,15}$/.test(dial)) {
    for (const a of $$('[data-bind-tel]')) {
      a.href = `tel:${dial}`;
      a.textContent = `Call ${phone}`;
    }
  }

  // press photo (uploaded from the back office)
  const photo = p.hero_image_url && safeUrl(p.hero_image_url);
  $('.press-photo').hidden = !photo;
  if (photo) $('[data-press-photo]').src = photo;

  // genres
  $('[data-list="genres"]').replaceChildren(...(p.genres || []).map((g) => el('li', { text: g })));

  // featured highlight (newest featured one): the strip under the hero and the big card in Highlights
  const highlights = [...(data.highlights || [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const featured = highlights.filter((h) => h.featured).sort((a, b) => b.sort_year - a.sort_year)[0];
  const fBox = $('.featured');
  if (featured) {
    $('[data-featured="title"]').textContent = featured.title;
    $('[data-featured="meta"]').textContent = [featured.year_label, featured.detail].filter(Boolean).join(' — ');
    $('[data-featured="sources"]').replaceChildren(...sourceLinks(featured));
    fBox.hidden = false;
  } else {
    fBox.hidden = true;
  }

  // Highlights, laid out like page 3 of the EPK: one featured card, then compact rows
  const card = $('[data-hl-feature]');
  card.hidden = !featured;
  if (featured) card.replaceChildren(...featureCard(featured));
  $('[data-list="highlights"]').replaceChildren(...highlights.filter((h) => h !== featured).map(highlightRow));

  $('.legend-stated').hidden = !highlights.some((h) => h.proof_level === 'artist_stated');

  // mixes
  const mixes = links.filter((l) => l.kind === 'mix').sort((a, b) => a.sort_order - b.sort_order);
  $('[data-list="mixes"]').replaceChildren(...mixes.map(mixCard));
  paintTriber();

  // reviews
  $('[data-list="reviews"]').replaceChildren(
    ...(data.reviews || []).map((r) =>
      el('figure', {},
        el('blockquote', { text: `“${r.quote.replace(/^[“"]|[”"]$/g, '')}”` }),
        el('figcaption', {}, `— ${r.author}`, r.source_label ? ' · ' : '', r.source_label ? link(r.source_label, r.source_url) : null),
      )),
  );

  // rider
  $('[data-list="rider_bring"]').replaceChildren(...(p.rider_bring || []).map((t) => el('li', { text: t })));
  $('[data-list="rider_venue"]').replaceChildren(...(p.rider_venue || []).map((t) => el('li', { text: t })));

  // footer socials
  const social = links.filter((l) => l.kind === 'social' || l.kind === 'booking').sort((a, b) => a.sort_order - b.sort_order);
  const socialItems = social.map((l) => el('li', {}, link(l.label, l.url)));
  if (!social.some((l) => /djedyed\.github\.io\/triber/.test(l.url))) socialItems.push(el('li', {}, link('TRIBER', TRIBER_URL)));
  $('[data-list="social"]').replaceChildren(...socialItems);
}

// A label written as "Event: apollotheater.org listing" shows "Event:" as plain text and links the rest.
function sourceItem(label, url) {
  const m = /^([^:]{1,24}):\s+(.+)$/.exec(label);
  if (!m) return url ? link(label, url) : document.createTextNode(label);
  return el('span', {}, `${m[1]}: `, url ? link(m[2], url) : m[2]);
}

function sourceLinks(h) {
  const out = [];
  if (h.source_label) out.push(sourceItem(h.source_label, h.source_url));
  if (h.source2_label && h.source2_url) out.push(sourceItem(h.source2_label, h.source2_url));
  return out;
}

function proofTag(h) {
  return el('span', { class: `tag tag-${h.proof_level}`, text: PROOF_LABEL[h.proof_level] || 'Source' });
}

function featureCard(h) {
  const photo = h.image_url && safeUrl(h.image_url);
  return [
    el('div', { class: 'hl-feature-copy' },
      el('p', { class: 'hl-feature-top' }, el('span', { class: 'hl-kicker', text: `Featured · ${h.year_label}` }), proofTag(h)),
      el('h3', { id: 'hl-feature-title', text: h.title }),
      h.detail ? el('p', { class: 'hl-feature-detail', text: h.detail }) : null,
      el('p', { class: 'hl-sources' }, ...sourceLinks(h))),
    photo
      ? el('figure', { class: 'hl-feature-photo' },
          el('img', { src: photo, alt: h.image_alt || h.title, loading: 'lazy', width: '520', height: '290' }),
          h.image_caption ? el('figcaption', { text: h.image_caption }) : null)
      : null,
  ];
}

function highlightRow(h) {
  const sub = h.subline || [h.venue, h.city].filter(Boolean).join(' · ') || h.detail;
  return el('li', { class: 'hl-row' },
    el('span', { class: 'hl-date', text: h.year_label }),
    el('div', { class: 'hl-what' }, el('h3', { text: h.title }), sub ? el('p', { text: sub }) : null),
    el('div', { class: 'hl-proof' }, proofTag(h), ...sourceLinks(h)));
}

function mixCard(m) {
  const card = el('article', { class: 'mix', 'data-title': m.label }, el('h3', { text: m.label }), m.note ? el('p', { text: m.note }) : null);
  const href = safeUrl(m.url);
  if (href && new URL(href).hostname.endsWith('mixcloud.com')) {
    const feed = encodeURIComponent(new URL(href).pathname);
    card.append(el('iframe', {
      src: `https://player-widget.mixcloud.com/widget/iframe/?hide_cover=1&hide_artwork=0&feed=${feed}`,
      title: `Mixcloud player: ${m.label}`,
      loading: 'lazy',
      allow: 'encrypted-media; fullscreen; autoplay',
    }));
  } else if (href) {
    card.append(link('Listen →', href));
  }
  return card;
}

// ---------- TRIBER ----------
// Mix titles are written differently in each place ("Africa Stand UP 17" vs "Africa Stand Up17"),
// so compare words: same letters and digits, or every word of the TRIBER title (3+ words) appears.
function words(s) {
  return String(s || '').toLowerCase().replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2').match(/[a-z0-9]+/g) || [];
}

function sameMix(epkTitle, triberTitle) {
  const a = words(epkTitle), b = words(triberTitle);
  if (!a.length || !b.length) return false;
  if (a.join('') === b.join('')) return true;
  return b.length >= 3 && b.every((w) => a.includes(w));
}

async function loadTriber() {
  try {
    const sb = await getClient();
    const { data, error } = await sb.from('mixes').select('id,title,genre,created_at').order('created_at', { ascending: false }).limit(60);
    if (error) throw error;
    triber = data || [];
    paintTriber();
  } catch (e) {
    console.info('TRIBER mix list not available; the TRIBER link still works.', e?.message || e);
  }
}

function paintTriber() {
  if (!triber || !triber.length) return;
  $('[data-triber-count]').textContent = `${triber.length} mixes and counting, newest first. Tap one to play it.`;
  const list = $('[data-triber-list]');
  list.replaceChildren(...triber.slice(0, 8).map((m) =>
    el('li', {}, link(m.title, triberMixUrl(m.id)), m.genre ? el('span', { text: m.genre }) : null)));
  list.hidden = false;
  for (const card of $$('.mix[data-title]')) {
    if ($('.on-triber', card)) continue;
    const hit = triber.find((t) => sameMix(card.dataset.title, t.title));
    if (hit) card.append(el('a', { class: 'on-triber', href: triberMixUrl(hit.id), target: '_blank', rel: 'noopener', text: 'Play it on TRIBER →' }));
  }
}

async function loadStatic() {
  const res = await fetch('content.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error('content.json missing');
  return res.json();
}

async function loadLive() {
  const sb = await getClient();
  const [profile, highlights, links, reviews] = await Promise.all([
    sb.from('epk_profile').select('*').eq('id', 1).maybeSingle(),
    sb.from('epk_highlights').select('*').eq('is_published', true).order('sort_order'),
    sb.from('epk_links').select('*').eq('is_published', true).order('sort_order'),
    sb.from('epk_reviews').select('*').eq('is_published', true).order('sort_order'),
  ]);
  const err = profile.error || highlights.error || links.error || reviews.error;
  if (err || !profile.data) throw err || new Error('No profile yet');
  return {
    generated_at: profile.data.updated_at,
    profile: profile.data,
    highlights: highlights.data,
    links: links.data,
    reviews: reviews.data,
  };
}

async function boot() {
  const triberLoaded = loadTriber();
  try {
    render(await loadStatic());
  } catch (e) {
    console.warn('Static content unavailable', e);
  }
  try {
    render(await loadLive());
  } catch (e) {
    console.info('Live content not available yet; showing the static press kit.', e?.message || e);
  }
  await triberLoaded;
}

// ---------- booking inquiry ----------
function setupForm() {
  const form = $('#inquiry');
  const status = $('.form-status', form);
  const button = $('button[type="submit"]', form);

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    status.className = 'form-status';
    const fd = new FormData(form);
    if (fd.get('website')) return; // honeypot: bots fill hidden fields

    const name = String(fd.get('name') || '').trim();
    const email = String(fd.get('email') || '').trim();
    if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      status.textContent = 'Please add your name and a valid email.';
      status.classList.add('err');
      return;
    }
    const guests = fd.get('guests') ? Number(fd.get('guests')) : null;
    const row = {
      name,
      email,
      phone: String(fd.get('phone') || '').trim() || null,
      event_date: fd.get('event_date') || null,
      event_type: fd.get('event_type') || null,
      venue: String(fd.get('venue') || '').trim() || null,
      city: String(fd.get('city') || '').trim() || null,
      guests: Number.isFinite(guests) ? guests : null,
      budget: String(fd.get('budget') || '').trim() || null,
      message: String(fd.get('message') || '').trim() || null,
      source: 'epk-site',
    };

    button.disabled = true;
    status.textContent = 'Sending…';
    try {
      const sb = await getClient();
      const { error } = await sb.from('epk_inquiries').insert(row);
      if (error) throw error;
      form.reset();
      status.textContent = 'Thank you — your inquiry is in. DJ Eddie Ed will be in touch.';
      status.classList.add('ok');
    } catch (e) {
      console.error(e);
      status.textContent = 'That didn’t go through. Please use the Calendly button above to reach DJ Eddie Ed.';
      status.classList.add('err');
    } finally {
      button.disabled = false;
    }
  });
}

boot();
setupForm();
