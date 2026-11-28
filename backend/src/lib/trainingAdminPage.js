// TRAINING VIDEOS admin tab (client round 5, item 2): add, edit, publish and hide training videos, and see how many
// people unlocked each one (by ad, by fee, free). Registered with registerAdminScript() from routes/training.js.
// Runs inside the /admin page and only uses window.registerAdminTab and ctx.api / ctx.h / ctx.toast (DOM built with
// textContent, so nothing typed by people is parsed as HTML).
// NOTE: plain JS in a string: no backticks, no dollar-brace sequences, no backslashes.
export const TRAINING_ADMIN_SCRIPT = `
(function(){
if (!window.registerAdminTab) return;

var MODES = [['ad_or_fee', 'Watch ads or pay a fee'], ['ad', 'Watch ads only'], ['fee', 'Pay a fee only'], ['free', 'Free for everyone']];
var STATUSES = [['draft', 'Draft (hidden from the app)'], ['published', 'Published (shown in the app)'], ['hidden', 'Hidden (taken off the app)']];
var MODE_LABEL = { ad_or_fee: 'Ads or fee', ad: 'Ads only', fee: 'Fee only', free: 'Free' };
var STATUS_LABEL = { draft: 'Draft', published: 'Published', hidden: 'Hidden' };
function isHttps(s){ return String(s || '').indexOf('https://') === 0; }

window.registerAdminTab('Training videos', function(box, ctx){
  var h = ctx.h, api = ctx.api, toast = ctx.toast;
  var listBox = h('div', {});
  var formBox = h('div', {});
  var rows = [];

  box.appendChild(h('h2', { class: 'serif', text: 'Training videos' }));
  box.appendChild(h('p', { class: 'sub', text: 'Training videos are hosted on your own server. Paste the https link to each video here. People see attractive thumbnails in Watch & Learn and unlock a video by watching ads or paying the fee. Only published videos appear in the app. Nothing is shown until you publish a video, so the library starts empty.' }));
  var addBtn = h('button', { class: 'btn small', text: 'Add a training video' });
  addBtn.onclick = function(){ openForm(null); };
  box.appendChild(h('div', { class: 'row', style: 'margin:10px 0' }, [addBtn]));
  box.appendChild(formBox);
  box.appendChild(listBox);

  function money(v, cur){
    if (!v) return 'Free';
    try { return (cur || 'NGN') + ' ' + Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }); } catch (e) { return String(v); }
  }

  function load(){
    api('GET', '/admin/api/training/videos').then(function(d){
      rows = d.items || [];
      renderList();
    }).catch(function(e){ toast(e.message, true); });
  }

  function renderList(){
    listBox.innerHTML = '';
    if (!rows.length) {
      listBox.appendChild(h('div', { class: 'ext' }, [h('div', { class: 'serif', style: 'font-size:18px;color:var(--fg)', text: 'No training videos yet' }), h('p', { text: 'Add your first video above. Until one is published, the app shows Training videos are coming soon.' })]));
      return;
    }
    rows.forEach(function(v){
      var toggle = h('button', { class: 'btn ghost small', text: v.status === 'published' ? 'Hide' : 'Publish' });
      toggle.onclick = function(){
        var next = v.status === 'published' ? 'hidden' : 'published';
        api('PUT', '/admin/api/training/videos/' + v.id, { status: next }).then(function(){ toast(next === 'published' ? 'Published' : 'Hidden from the app'); load(); }).catch(function(e){ toast(e.message, true); });
      };
      var edit = h('button', { class: 'btn ghost small', text: 'Edit' });
      edit.onclick = function(){ openForm(v); };
      var u = v.unlocks || { total: 0, ad: 0, fee: 0, free: 0 };
      var summary = MODE_LABEL[v.unlockMode] + (v.unlockMode === 'fee' || v.unlockMode === 'ad_or_fee' ? ' · ' + money(v.fee, v.currency) : '') + (v.unlockMode === 'ad' || v.unlockMode === 'ad_or_fee' ? ' · ' + v.adsRequired + ' ad' + (v.adsRequired === 1 ? '' : 's') : '');
      listBox.appendChild(h('div', { class: 'card', style: 'margin-bottom:10px' }, [
        h('div', { class: 'row', style: 'gap:10px;align-items:flex-start;flex-wrap:wrap' }, [
          v.thumbnailUrl ? h('img', { src: v.thumbnailUrl, alt: '', style: 'width:96px;height:54px;border-radius:8px;object-fit:cover' }) : h('div', { style: 'width:96px;height:54px;border-radius:8px;background:var(--line,#eee)' }),
          h('div', { class: 'grow', style: 'min-width:180px' }, [
            h('div', { style: 'font-weight:600', text: v.title }),
            h('div', { class: 'meta', text: (v.category || 'General') + ' · ' + STATUS_LABEL[v.status] + ' · ' + summary }),
            h('div', { class: 'meta', text: 'Unlocked by ad: ' + u.ad + ' · by fee: ' + u.fee + ' · free: ' + u.free + ' · total: ' + u.total + ' · paid checkouts: ' + (v.paidCount || 0) }),
          ]),
          h('div', { class: 'row', style: 'gap:6px' }, [edit, toggle]),
        ]),
      ]));
    });
  }

  function openForm(v){
    formBox.innerHTML = '';
    var isNew = !v;
    var title = h('input', { type: 'text', maxlength: '120', style: 'width:100%;box-sizing:border-box', placeholder: 'e.g. Introduction to Expository Preaching' });
    var category = h('input', { type: 'text', maxlength: '40', style: 'width:100%;box-sizing:border-box', placeholder: 'General' });
    var desc = h('textarea', { rows: '3', maxlength: '2000', style: 'width:100%;box-sizing:border-box', placeholder: 'What the training covers' });
    var thumb = h('input', { type: 'url', maxlength: '600', style: 'width:100%;box-sizing:border-box', placeholder: 'https://yourserver.org/training/thumbs/preaching.jpg' });
    var video = h('input', { type: 'url', maxlength: '600', style: 'width:100%;box-sizing:border-box', placeholder: 'https://yourserver.org/training/videos/preaching.mp4' });
    var mins = h('input', { type: 'number', min: '0', max: '1440', style: 'width:120px' });
    var mats = h('input', { type: 'url', maxlength: '600', style: 'width:100%;box-sizing:border-box', placeholder: 'Optional: https link to the notes or workbook' });
    var mode = h('select', { style: 'width:100%;box-sizing:border-box' }, MODES.map(function(m){ return h('option', { value: m[0], text: m[1] }); }));
    var ads = h('input', { type: 'number', min: '1', max: '10', style: 'width:120px' });
    var fee = h('input', { type: 'number', min: '0', step: '0.01', style: 'width:160px', placeholder: '0' });
    var cur = h('input', { type: 'text', maxlength: '3', style: 'width:100px', placeholder: 'NGN' });
    var sort = h('input', { type: 'number', min: '-10000', max: '10000', style: 'width:120px' });
    var status = h('select', { style: 'width:100%;box-sizing:border-box' }, STATUSES.map(function(s){ return h('option', { value: s[0], text: s[1] }); }));
    if (v) {
      title.value = v.title || ''; category.value = v.category || ''; desc.value = v.description || ''; thumb.value = v.thumbnailUrl || '';
      video.value = v.videoUrl || ''; mins.value = v.durationSec ? String(Math.round(v.durationSec / 60)) : ''; mats.value = v.materialsUrl || '';
      mode.value = v.unlockMode; ads.value = String(v.adsRequired || 1); fee.value = v.fee ? String(v.fee) : ''; cur.value = v.currency || 'NGN';
      sort.value = String(v.sortOrder || 0); status.value = v.status;
    } else {
      mode.value = 'ad_or_fee'; ads.value = '1'; cur.value = 'NGN'; sort.value = '0'; status.value = 'draft';
    }
    function row(label, el, hint){
      return h('div', { class: 'row', style: 'margin-top:10px;align-items:flex-start' }, [
        h('span', { class: 'meta', style: 'width:150px;flex:none;padding-top:8px', text: label }),
        h('div', { class: 'grow' }, [el, hint ? h('div', { class: 'meta', style: 'margin-top:4px', text: hint }) : null]),
      ]);
    }
    var save = h('button', { class: 'btn small', text: isNew ? 'Add video' : 'Save changes' });
    var cancel = h('button', { class: 'btn ghost small', text: 'Cancel' });
    cancel.onclick = function(){ formBox.innerHTML = ''; };
    save.onclick = function(){
      if (!title.value.trim()) { toast('Give the video a title', true); return; }
      if (!isHttps(video.value.trim())) { toast('The video link must start with https://', true); return; }
      if (thumb.value.trim() && !isHttps(thumb.value.trim())) { toast('The thumbnail link must start with https://', true); return; }
      if (mats.value.trim() && !isHttps(mats.value.trim())) { toast('The materials link must start with https://', true); return; }
      var m = mode.value;
      if ((m === 'fee' || m === 'ad_or_fee') && !(Number(fee.value) > 0)) { toast('Set a fee above zero for fee unlocks, or choose Watch ads only', true); return; }
      var p = {
        title: title.value.trim(), category: category.value.trim() || 'General', description: desc.value.trim(),
        thumbnailUrl: thumb.value.trim() || null, videoUrl: video.value.trim(), materialsUrl: mats.value.trim() || null,
        durationSec: mins.value ? Math.round(Number(mins.value) * 60) : 0, unlockMode: m,
        adsRequired: ads.value ? Number(ads.value) : 1, fee: fee.value ? Number(fee.value) : 0,
        currency: (cur.value.trim() || 'NGN').toUpperCase(), sortOrder: sort.value ? Number(sort.value) : 0, status: status.value,
      };
      save.disabled = true;
      var call = isNew ? api('POST', '/admin/api/training/videos', p) : api('PUT', '/admin/api/training/videos/' + v.id, p);
      call.then(function(){ toast(isNew ? 'Video added' : 'Saved'); formBox.innerHTML = ''; load(); }).catch(function(e){ toast(e.message, true); save.disabled = false; });
    };
    formBox.appendChild(h('div', { class: 'card', style: 'margin-bottom:14px' }, [
      h('div', { class: 'serif', style: 'font-size:18px;color:var(--fg)', text: isNew ? 'New training video' : 'Edit training video' }),
      row('Title', title), row('Category', category, 'Shown as a chip in the library, e.g. Preaching, Leadership, Finance'),
      row('Description', desc), row('Thumbnail link', thumb, 'Https image link shown on the card'),
      row('Video link', video, 'Https link to the video on your server (MP4 or HLS works best)'),
      row('Duration (minutes)', mins), row('Learning materials', mats, 'Optional link opened after unlock'),
      row('How to unlock', mode), row('Ads to watch', ads, 'Used when ads unlock the video (1 to 10)'),
      row('Fee', fee, 'In major units, e.g. 2500 for NGN 2,500. Used when a fee unlocks the video.'),
      row('Currency', cur), row('Sort order', sort, 'Lower numbers appear first'), row('Status', status),
      h('div', { class: 'row', style: 'gap:8px;margin-top:14px' }, [save, cancel]),
    ]));
    formBox.scrollIntoView ? formBox.scrollIntoView({ behavior: 'smooth', block: 'start' }) : null;
  }

  load();
});
})();
`;
