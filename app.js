(() => {
  'use strict';
  const SERVICE = '7a1f0001-5e8d-4c91-a3b2-4e5350470001';
  const CONTROL = '7a1f0002-5e8d-4c91-a3b2-4e5350470001';
  const STATUS = '7a1f0003-5e8d-4c91-a3b2-4e5350470001';
  const STORAGE_KEY = 'padlab-profile-v1';
  const AXES = [
    { id:'lx', title:'X axis', group:'left', gpio:32, min:0, center:1886, max:4095, deadzone:75, gain:1, curve:1, invert:false },
    { id:'ly', title:'Y axis', group:'left', gpio:33, min:0, center:1856, max:4095, deadzone:75, gain:1, curve:1, invert:true },
    { id:'rx', title:'X axis', group:'right', gpio:34, min:0, center:1840, max:4095, deadzone:75, gain:1, curve:1, invert:false },
    { id:'ry', title:'Y axis', group:'right', gpio:35, min:0, center:1815, max:4095, deadzone:75, gain:1, curve:1, invert:true }
  ];
  const BUTTONS = ['A','B','X','Y','LB','RB','LT','RT','START','SELECT','L3','R3','D-UP','D-DOWN','D-LEFT','D-RIGHT'];
  const BUTTON_LABELS = {'D-UP':'D-pad up','D-DOWN':'D-pad down','D-LEFT':'D-pad left','D-RIGHT':'D-pad right'};
  const clone = x => JSON.parse(JSON.stringify(x));
  const defaultAxes = () => Object.fromEntries(AXES.map(a => [a.id, clone(a)]));
  const initialProfile = () => ({ schema:'padlab-profile', version:1, name:'My controller', axes:defaultAxes(), macros:[] });
  let profile = loadProfile();
  let selectedMacroId = null;
  let device = null, server = null, controlChar = null, statusChar = null;
  let suppressDisconnectToast = false;
  let raw = null, samples = [], macroBusy = false;
  let testerRunning = false, testerFrame = null, testerPadIndex = null, testerLayoutKey = '';
  const STANDARD_PAD_GROUPS = {
    shoulders: [[4,'LB'],[5,'RB'],[6,'LT'],[7,'RT']],
    face: [[0,'A'],[1,'B'],[2,'X'],[3,'Y']],
    menu: [[8,'View'],[9,'Menu'],[10,'L3'],[11,'R3'],[16,'Guide']],
    dpad: [[12,'↑'],[13,'↓'],[14,'←'],[15,'→']]
  };
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];

  function loadProfile() {
    try {
      const p = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (p?.schema === 'padlab-profile' && p.version === 1 && p.axes) {
        const savedAxes = p.axes;
        p.axes = Object.fromEntries(AXES.map(def => [def.id, { ...def, ...(savedAxes[def.id] || {}) }]));
        p.macros = Array.isArray(p.macros) ? p.macros : [];
        p.name = typeof p.name === 'string' ? p.name : 'My controller';
        return p;
      }
    } catch { /* use measured defaults */ }
    return initialProfile();
  }
  function persist() {
    let saved = true;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(profile)); } catch { saved = false; }
    $('#save-indicator').innerHTML = saved ? '<i></i> Saved locally' : '<i></i> Session only';
    $('#profile-name-display').textContent = profile.name;
    $('#profile-meta').textContent = `4 calibrated axes · ${profile.macros.length} ${profile.macros.length === 1 ? 'sequence' : 'sequences'}`;
  }
  function toast(message, kind='') {
    const el = document.createElement('div'); el.className = `toast ${kind}`; el.textContent = message;
    $('#toast-region').append(el); setTimeout(() => el.remove(), 3800);
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function axis(id) { return profile.axes[id]; }
  function axisRow(a) {
    const curveName = v => ({'0.7':'Soft','1':'Linear','1.5':'Precise','2':'Firm'}[String(v)] || 'Custom');
    return `<div class="axis-row" data-axis-row="${a.id}">
      <div class="axis-head"><span class="axis-code">${a.id.toUpperCase()}</span><b>${a.title}</b><span class="gpio-tag">GPIO ${a.gpio}</span></div>
      <div class="axis-control-grid">
        <label><span class="field-label">Min</span><input type="number" min="0" max="4095" data-axis="${a.id}" data-field="min" value="${a.min}"></label>
        <label><span class="field-label">Centre</span><input type="number" min="0" max="4095" data-axis="${a.id}" data-field="center" value="${a.center}"></label>
        <label><span class="field-label">Max</span><input type="number" min="0" max="4095" data-axis="${a.id}" data-field="max" value="${a.max}"></label>
        <label><span class="field-label">Deadzone · ADC</span><input type="number" min="0" max="1200" data-axis="${a.id}" data-field="deadzone" value="${a.deadzone}"></label>
      </div>
      <div class="axis-options">
        <label><span class="field-label">Response curve</span><select data-axis="${a.id}" data-field="curve"><option value="0.7" ${Number(a.curve)===.7?'selected':''}>Soft · 0.7</option><option value="1" ${Number(a.curve)===1?'selected':''}>Linear · 1.0</option><option value="1.5" ${Number(a.curve)===1.5?'selected':''}>Precise · 1.5</option><option value="2" ${Number(a.curve)===2?'selected':''}>Firm · 2.0</option></select></label>
        <label><span class="field-label">Sensitivity</span><span class="range-field"><input type="range" min="0.5" max="2" step="0.05" data-axis="${a.id}" data-field="gain" value="${a.gain}"><output>${Number(a.gain).toFixed(2)}×</output></span></label>
      </div>
      <label class="invert-toggle"><input type="checkbox" data-axis="${a.id}" data-field="invert" ${a.invert?'checked':''}> Invert direction</label>
    </div>`;
  }
  function renderAxes() {
    $('#left-axes').innerHTML = ['lx','ly'].map(id => axisRow(axis(id))).join('');
    $('#right-axes').innerHTML = ['rx','ry'].map(id => axisRow(axis(id))).join('');
    $('#centre-summary').innerHTML = AXES.map(a => `<div class="centre-chip"><span>${a.id.toUpperCase()}</span><b>${axis(a.id).center}</b></div>`).join('');
    $('#range-capture').innerHTML = AXES.map(a => `<div class="range-row"><b>${a.id.toUpperCase()}</b><button data-capture="min" data-axis="${a.id}">MIN <strong>${axis(a.id).min}</strong></button><button data-capture="max" data-axis="${a.id}">MAX <strong>${axis(a.id).max}</strong></button></div>`).join('');
    renderTelemetry();
  }
  function mapRaw(a, value) {
    const center = Number(a.center), min = Number(a.min), max = Number(a.max);
    const delta = Number(value) - center;
    const usable = delta >= 0 ? Math.max(1, max-center) : Math.max(1, center-min);
    const dz = Math.min(.95, Number(a.deadzone) / usable);
    let amount = Math.abs(delta) / usable;
    amount = amount <= dz ? 0 : (amount - dz) / (1 - dz);
    amount = Math.min(1, Math.pow(Math.max(0, amount), Number(a.curve)) * Number(a.gain));
    return (delta < 0 ? -amount : amount) * (a.invert ? -1 : 1);
  }
  function renderTelemetry() {
    const value = key => raw && Number.isFinite(Number(raw[key])) ? Number(raw[key]) : axis(key).center;
    for (const group of ['left','right']) {
      const xKey = group === 'left' ? 'lx':'rx', yKey = group === 'left' ? 'ly':'ry';
      const x = mapRaw(axis(xKey), value(xKey)), y = mapRaw(axis(yKey), value(yKey));
      const dot = $(`#${group}-dot`); dot.style.left = `${50 + x*39}%`; dot.style.top = `${50 - y*39}%`;
      $(`#${group}-position`).innerHTML = `X ${x.toFixed(2)} <span>·</span> Y ${y.toFixed(2)}`;
      $(`#${group}-meter`).style.width = `${Math.min(100, Math.round(Math.hypot(x,y)*70))}%`;
    }
  }
  function updateRaw(next) {
    if (!next || typeof next !== 'object') return;
    const parsed = {};
    for (const a of AXES) if (Number.isFinite(Number(next[a.id]))) parsed[a.id] = Math.max(0, Math.min(4095, Number(next[a.id])));
    if (Object.keys(parsed).length === 4) { raw = parsed; samples.push(parsed); if (samples.length > 32) samples.shift(); renderTelemetry(); }
  }
  function setConnection(connected, name='ESP32 Gamepad') {
    const pill = $('#connection-pill'); pill.className = `pill ${connected?'online':'offline'}`;
    pill.querySelector('span').textContent = connected ? 'Connected' : 'Not connected';
    $('#device-name').textContent = name;
    $('#device-subtitle').textContent = connected ? 'BLE config link · Xbox HID remains active' : 'Bluetooth controller · ready to pair';
    $('#connect-btn').classList.toggle('hidden', connected);
    $('#disconnect-btn').classList.toggle('hidden', !connected);
    $('#firmware-status').textContent = connected ? 'Connected · configuration service ready' : location.protocol === 'file:' ? 'Open run.bat for Bluetooth connection' : 'Firmware bridge required for device features';
  }
  function decode(bytes) { return new TextDecoder().decode(bytes); }
  function receiveStatus(event) {
    try {
      const message = JSON.parse(decode(event.target.value));
      if (message.raw) updateRaw(message.raw);
      if (message.axes && typeof message.axes === 'object') {
        for (const a of AXES) if (message.axes[a.id]) profile.axes[a.id] = { ...profile.axes[a.id], ...message.axes[a.id] };
        renderAxes(); persist();
      }
      if (message.ok === false) toast(message.error || 'The controller rejected that command.', 'error');
      else if (message.message) toast(message.message, 'success');
      if (message.macro === 'started') { macroBusy = true; renderMacroList(); }
      if (message.macro === 'stopped' || message.macro === 'complete') { macroBusy = false; renderMacroList(); }
    } catch { /* status updates may include plain-text firmware info */ }
  }
  async function connect() {
    if (location.protocol === 'file:') { toast('Bluetooth needs the local app server. Close this tab and open run.bat.', 'error'); return; }
    if (!navigator.bluetooth) { toast('Bluetooth setup needs Chrome or Edge on a computer with Bluetooth LE.', 'error'); return; }
    let selected;
    try {
      selected = await navigator.bluetooth.requestDevice({ acceptAllDevices:true, optionalServices:[SERVICE] });
    } catch (e) {
      if (e.name === 'AbortError') return;
      if (e.name === 'NotFoundError') {
        toast('No BLE device was selected or found. Turn on the controller, disconnect it from Windows while scanning, and make sure PadLab firmware is uploaded.', 'error');
      } else {
        toast(`Bluetooth scan failed: ${e.message || e}`, 'error');
      }
      return;
    }
    device = selected;
    device.addEventListener('gattserverdisconnected', () => {
      server=null; controlChar=null; statusChar=null; raw=null; samples=[]; macroBusy=false;
      renderTelemetry(); renderMacroList(); renderMacroEditor(); setConnection(false);
      if (!suppressDisconnectToast) toast('Controller disconnected.');
      suppressDisconnectToast=false;
    });
    try {
      server = await device.gatt.connect();
      const service = await server.getPrimaryService(SERVICE);
      controlChar = await service.getCharacteristic(CONTROL);
      statusChar = await service.getCharacteristic(STATUS);
      await statusChar.startNotifications(); statusChar.addEventListener('characteristicvaluechanged', receiveStatus);
      setConnection(true, device.name || 'ESP32 Gamepad');
      await send({ op:'get' });
      toast('Connected to the controller.', 'success');
    } catch (e) {
      if (device?.gatt?.connected) {
        suppressDisconnectToast=true;
        device.gatt.disconnect();
        setTimeout(()=>{suppressDisconnectToast=false;},2000);
      }
      setConnection(false);
      if (e.name === 'NotFoundError') {
        toast('Device found, but PadLab firmware is missing its configuration service. Upload firmware/PadLabGamepad/PadLabGamepad.ino, then reconnect.', 'error');
      } else {
        toast(`Connection failed: ${e.message || e}`, 'error');
      }
    }
  }
  async function send(packet) {
    if (!controlChar) throw new Error('Connect the controller first.');
    const bytes = new TextEncoder().encode(JSON.stringify(packet));
    if (bytes.length > 480) throw new Error('This command is too large for the BLE control channel. Shorten the script.');
    if (controlChar.writeValueWithResponse) await controlChar.writeValueWithResponse(bytes);
    else await controlChar.writeValue(bytes);
  }
  async function applyConfig() {
    const cfg = {};
    for (const a of AXES) {
      const s=axis(a.id);
      if(s.min>=s.center||s.center>=s.max||s.deadzone>=Math.min(s.center-s.min,s.max-s.center)) { toast(`${a.id.toUpperCase()} needs a smaller deadzone or a wider calibrated range.`, 'error'); return; }
      cfg[a.id]={ min:+s.min, center:+s.center, max:+s.max, deadzone:+s.deadzone, gain:+s.gain, curve:+s.curve, invert:!!s.invert };
    }
    try { await send({op:'config',axes:cfg}); toast('Settings sent to the ESP32.', 'success'); }
    catch(e) { toast(e.message || 'Could not send settings.', 'error'); }
  }
  function downloadProfile() {
    const payload = { ...profile, exportedAt:new Date().toISOString() };
    const blob = new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
    const link=document.createElement('a'); link.href=URL.createObjectURL(blob); link.download=`${profile.name.trim().replace(/[^a-z0-9_-]+/gi,'-').toLowerCase() || 'padlab-profile'}.json`; link.click(); URL.revokeObjectURL(link.href);
    toast('Profile exported as JSON.', 'success');
  }
  function validProfile(p) {
    if (!p || p.schema !== 'padlab-profile' || p.version !== 1 || !p.axes || !Array.isArray(p.macros)) throw new Error('This file is not a PadLab v1 profile.');
    for (const a of AXES) {
      const v=p.axes[a.id]; if (!v) throw new Error(`Profile is missing ${a.id.toUpperCase()} calibration.`);
      for (const f of ['min','center','max','deadzone','gain','curve']) if (!Number.isFinite(Number(v[f]))) throw new Error(`Invalid ${f} for ${a.id.toUpperCase()}.`);
      if (+v.min < 0 || +v.max > 4095 || +v.min >= +v.center || +v.center >= +v.max || +v.deadzone < 0 || +v.deadzone > 1200 || +v.deadzone >= Math.min(+v.center- +v.min,+v.max- +v.center) || +v.gain < .5 || +v.gain > 2 || +v.curve < .5 || +v.curve > 2.5) throw new Error(`Calibration range for ${a.id.toUpperCase()} is invalid.`);
    }
    if (p.macros.length > 100) throw new Error('This profile contains too many sequences.');
    for (const m of p.macros) {
      if (!m || typeof m.name !== 'string' || !Array.isArray(m.steps)) throw new Error('A sequence in this profile is malformed.');
      validateMacro(m);
    }
    return true;
  }
  function newMacro() {
    const m={id:crypto.randomUUID(),name:`Sequence ${profile.macros.length+1}`,repeat:1,steps:[{type:'button',button:'A',ms:120},{type:'wait',ms:100}]};
    profile.macros.push(m); selectedMacroId=m.id; persist(); renderMacroList(); renderMacroEditor();
  }
  function selectedMacro() { return profile.macros.find(m=>m.id===selectedMacroId); }
  function macroSummary(m) { const n=m.steps.length; return `${n} ${n===1?'step':'steps'} · ${m.repeat||1}× repeat`; }
  function renderMacroList() {
    $('#macro-count').textContent=profile.macros.length;
    $('#macro-empty').classList.toggle('hidden',profile.macros.length>0);
    $('#macro-list').innerHTML=profile.macros.map(m=>`<div class="macro-card ${m.id===selectedMacroId?'selected':''}" data-macro-id="${escapeHtml(m.id)}"><b>${escapeHtml(m.name)}</b><span>${macroSummary(m)}</span><span class="macro-chevron">›</span></div>`).join('');
  }
  function renderStep(step,index) {
    let controls='';
    if(step.type==='button') controls=`<select class="step-input" data-step-field="button">${BUTTONS.map(b=>`<option value="${b}" ${step.button===b?'selected':''}>${BUTTON_LABELS[b]||b}</option>`).join('')}</select>`;
    if(step.type==='stick') controls=`<select class="step-input" data-step-field="stick"><option value="left" ${step.stick==='left'?'selected':''}>Left stick</option><option value="right" ${step.stick==='right'?'selected':''}>Right stick</option></select><input class="step-input" aria-label="X position" type="number" min="-100" max="100" data-step-field="x" value="${Number(step.x)||0}" placeholder="X"><input class="step-input" aria-label="Y position" type="number" min="-100" max="100" data-step-field="y" value="${Number(step.y)||0}" placeholder="Y">`;
    if(step.type==='wait') controls='<span class="step-time">No controller input</span>';
    return `<div class="step-row" data-step-index="${index}"><span class="step-index">${String(index+1).padStart(2,'0')}</span><select class="step-kind" data-step-field="type"><option value="button" ${step.type==='button'?'selected':''}>Button hold</option><option value="stick" ${step.type==='stick'?'selected':''}>Stick position</option><option value="wait" ${step.type==='wait'?'selected':''}>Wait</option></select><div class="step-control">${controls}</div><label><span class="step-time">ms</span><input class="step-input" type="number" min="20" max="5000" step="10" data-step-field="ms" value="${Math.max(20,Number(step.ms)||100)}"></label><button class="remove-step" data-remove-step="${index}" title="Remove step">×</button></div>`;
  }
  function renderMacroEditor() {
    const m=selectedMacro(), root=$('#macro-editor-content');
    if(!m){root.innerHTML='<div class="editor-empty"><div class="editor-illustration">↳</div><h3>Select a sequence to edit</h3><p>Or create a new one to start building your controller script.</p></div>';return;}
    root.innerHTML=`<div class="macro-editor-head"><div class="macro-title-fields"><input class="name-input" id="macro-name" maxlength="40" value="${escapeHtml(m.name)}" aria-label="Sequence name"></div><div class="macro-actions"><button class="button outline small" id="duplicate-macro">Duplicate</button><button class="button quiet small" id="delete-macro">Delete</button></div></div>
      <div class="macro-meta"><label>Repeat <select id="macro-repeat" class="repeat-select">${[1,2,3,4,5].map(n=>`<option value="${n}" ${Number(m.repeat)===n?'selected':''}>${n} ${n===1?'time':'times'}</option>`).join('')}</select></label><span>·</span><span>Max 8 steps · 15 sec per run</span></div>
      <div class="steps-heading"><h4>Sequence steps</h4><span>${m.steps.length} / 8</span></div><div class="step-list">${m.steps.map(renderStep).join('')}</div>
      <div class="add-step-row"><button class="button mini" data-add-step="button">＋ Button</button><button class="button mini" data-add-step="stick">＋ Stick</button><button class="button mini" data-add-step="wait">＋ Wait</button></div>
      <div class="macro-run-row"><p>Runs on the ESP32 · finite repeats only · stop is always available</p><button class="button ${macroBusy?'danger':'primary'}" id="run-macro" ${macroBusy?'':' '}>${macroBusy?'■ Stop sequence':'▶ Run on controller'}</button></div>`;
  }
  function updateMacroFromEditor(target) {
    const m=selectedMacro(); if(!m)return;
    if(target.id==='macro-name') m.name=target.value||'Untitled sequence';
    if(target.id==='macro-repeat') m.repeat=Number(target.value);
    const row=target.closest('[data-step-index]');
    if(row && target.dataset.stepField) {
      const step=m.steps[Number(row.dataset.stepIndex)], field=target.dataset.stepField;
      if(field==='type') { const old=step; m.steps[Number(row.dataset.stepIndex)] = target.value==='button'?{type:'button',button:old.button||'A',ms:old.ms||100}:target.value==='stick'?{type:'stick',stick:'left',x:0,y:0,ms:old.ms||100}:{type:'wait',ms:old.ms||100}; renderMacroEditor(); }
      else if(field==='button'||field==='stick') step[field]=target.value;
      else if(field==='ms'||field==='x'||field==='y') step[field]=Math.max(field==='ms'?20:-100,Math.min(field==='ms'?5000:100,Number(target.value)||0));
    }
    persist(); renderMacroList();
  }
  function validateMacro(m) {
    if(!m || !Array.isArray(m.steps) || !m.steps.length || m.steps.length>8) throw new Error('A sequence needs 1–8 steps.');
    if(!Number.isInteger(Number(m.repeat)) || m.repeat<1 || m.repeat>5) throw new Error('Repeat must be between 1 and 5.');
    let duration=0;
    for(const s of m.steps){
      const ms=Number(s.ms); if(!Number.isFinite(ms)||ms<20||ms>5000) throw new Error('Each step must last 20–5000 ms.'); duration+=ms;
      if(!['button','stick','wait'].includes(s.type)) throw new Error('Unsupported step type.');
      if(s.type==='button'&&!BUTTONS.includes(s.button)) throw new Error('Unsupported button in sequence.');
      if(s.type==='stick'&&(!['left','right'].includes(s.stick)||!Number.isFinite(Number(s.x))||!Number.isFinite(Number(s.y))||Math.abs(Number(s.x))>100||Math.abs(Number(s.y))>100)) throw new Error('Stick values must be between −100 and 100.');
    }
    if(duration*Number(m.repeat)>15000) throw new Error('A sequence can run for at most 15 seconds including repeats. Shorten its steps.');
  }
  async function runMacro() {
    if(macroBusy) { try { await send({op:'stop'}); macroBusy=false; renderMacroList(); renderMacroEditor(); toast('Stop sent to controller.', 'success'); } catch(e){toast(e.message,'error');} return; }
    const m=selectedMacro(); if(!m)return;
    try {
      validateMacro(m);
      const steps=m.steps.map(s=>s.type==='button'?['b',s.button,Number(s.ms)]:s.type==='stick'?['s',s.stick==='left'?'l':'r',Number(s.x),Number(s.y),Number(s.ms)]:['w',Number(s.ms)]);
      await send({op:'run',repeat:Number(m.repeat),steps});
      macroBusy=true; renderMacroList(); renderMacroEditor(); toast('Sequence started on the ESP32.', 'success');
    }
    catch(e){toast(e.message || 'Could not start sequence.', 'error');}
  }
  function stopConfirm() {
    if(!macroBusy){runMacro();return;}
    const d=$('#confirm-dialog'); $('#dialog-title').textContent='Stop sequence?'; $('#dialog-copy').textContent='The ESP32 will release macro controls and stop the current sequence.';
    d.showModal();
    d.addEventListener('close',async function handle(){d.removeEventListener('close',handle);if(d.returnValue==='confirm')await runMacro();},{once:true});
  }
  function testerStatus(title, copy, state='waiting') {
    $('#tester-status-title').textContent=title;
    $('#tester-status-copy').textContent=copy;
    const pill=$('#tester-status-pill');
    pill.className=`tester-status-pill ${state}`;
    pill.querySelector('span').textContent=state==='online'?'Connected':state==='scanning'?'Scanning':state==='error'?'Unavailable':'Waiting';
  }
  function setTesterLayout(gamepad) {
    const standard=gamepad.mapping==='standard';
    const key=`${standard?'standard':'raw'}:${gamepad.buttons.length}`;
    if(key===testerLayoutKey)return;
    testerLayoutKey=key;
    const groups=$('#tester-raw-buttons');
    const named=$('.tester-button-groups');
    $('#tester-mapping-note').classList.toggle('hidden',standard);
    if(!standard){
      named.classList.add('hidden'); groups.classList.remove('hidden');
      for(const id of ['tester-shoulders','tester-face','tester-menu','tester-dpad'])$(`#${id}`).replaceChildren();
      $('#tester-trigger-values').replaceChildren();
      $('#tester-mapping-note').textContent='The browser has not identified a standard button layout for this controller. Labels below use the raw button numbers reported by the browser.';
      groups.innerHTML=Array.from({length:gamepad.buttons.length},(_,i)=>`<button type="button" class="tester-key" data-tester-index="${i}" tabindex="-1" aria-pressed="false"><span class="tester-key-label">Button ${i}</span><span class="tester-key-value">0%</span></button>`).join('');
      return;
    }
    groups.classList.add('hidden'); groups.replaceChildren(); named.classList.remove('hidden');
    const containers={shoulders:$('#tester-shoulders'),face:$('#tester-face'),menu:$('#tester-menu'),dpad:$('#tester-dpad')};
    for(const [group,items] of Object.entries(STANDARD_PAD_GROUPS)){
      containers[group].innerHTML=items.filter(([i])=>i<gamepad.buttons.length).map(([i,label])=>`<button type="button" class="tester-key ${group==='dpad'?'dpad-key':''}" data-tester-index="${i}" tabindex="-1" aria-pressed="false"><span class="tester-key-label">${label}</span><span class="tester-key-value">0%</span></button>`).join('');
    }
    $('#tester-trigger-values').innerHTML=[[6,'LT'],[7,'RT']].filter(([i])=>i<gamepad.buttons.length).map(([i,label])=>`<div class="tester-trigger-row"><b>${label}</b><div class="tester-trigger-track"><span data-trigger-fill="${i}"></span></div><span data-trigger-value="${i}">0%</span></div>`).join('');
  }
  function renderTesterGamepad(gamepad) {
    setTesterLayout(gamepad);
    const buttonNodes=$$('[data-tester-index]');
    let pressed=0;
    for(const node of buttonNodes){
      const i=Number(node.dataset.testerIndex), button=gamepad.buttons[i];
      const value=Math.max(0,Math.min(1,Number(button?.value)||0));
      const active=!!button?.pressed||value>=.5;
      if(active)pressed++;
      node.classList.toggle('is-pressed',active);
      node.setAttribute('aria-pressed',String(active));
      node.querySelector('.tester-key-value').textContent=`${Math.round(value*100)}%`;
    }
    for(const fill of $$('[data-trigger-fill]')){
      const value=Math.round((Number(gamepad.buttons[Number(fill.dataset.triggerFill)]?.value)||0)*100);
      fill.style.width=`${value}%`;
      $(`[data-trigger-value="${fill.dataset.triggerFill}"]`).textContent=`${value}%`;
    }
    $('#tester-pressed-count').textContent=`${pressed} held`;
    const axisValue=i=>Math.max(-1,Math.min(1,Number(gamepad.axes[i])||0));
    const [lx,ly,rx,ry]=[0,1,2,3].map(axisValue);
    for(const [id,value] of [['lx',lx],['ly',ly],['rx',rx],['ry',ry]])$(`#tester-${id}`).textContent=value.toFixed(2);
    $('#tester-left-dot').style.transform=`translate(${lx*39}px, ${ly*39}px)`;
    $('#tester-right-dot').style.transform=`translate(${rx*39}px, ${ry*39}px)`;
    const meta=$('#tester-device-meta');
    meta.textContent=`${gamepad.buttons.length} buttons · ${gamepad.axes.length} axes · ${gamepad.mapping==='standard'?'standard layout':'raw layout'}`;
    $('#tester-device').disabled=false;
    testerStatus('Controller detected',`Input is live from ${gamepad.id || 'your gamepad'}. Press controls to check each one.`, 'online');
  }
  function readTesterGamepads(preferredIndex=null) {
    let pads=[];
    try { pads=Array.from(navigator.getGamepads?.()||[]).filter(p=>p?.connected); } catch { pads=[]; }
    const select=$('#tester-device'), previous=String(testerPadIndex??'');
    const signature=pads.map(p=>`${p.index}:${p.id}`).join('|');
    if(select.dataset.signature!==signature){
      select.dataset.signature=signature;
      select.replaceChildren();
      for(const pad of pads){const option=document.createElement('option');option.value=String(pad.index);option.textContent=pad.id||`Controller ${pad.index+1}`;select.append(option);}
    }
    if(!pads.length){
      testerPadIndex=null; select.disabled=true; $('#tester-device-meta').textContent='No gamepad reported to this tab yet; press a controller button while this page is focused.';
      if(testerRunning){testerStatus('Waiting for controller input','Keep this page focused, then press a controller button or move a stick.','scanning');}
      resetTesterIndicators();
      return;
    }
    const desired=preferredIndex!==null?String(preferredIndex):previous;
    const selected=pads.find(p=>String(p.index)===desired)||pads.find(p=>String(p.index)===String(select.value))||pads[0];
    testerPadIndex=selected.index;select.value=String(selected.index);renderTesterGamepad(selected);
  }
  function resetTesterIndicators() {
    $('#tester-pressed-count').textContent='0 held';
    $$('[data-tester-index]').forEach(n=>{n.classList.remove('is-pressed');n.setAttribute('aria-pressed','false');n.querySelector('.tester-key-value').textContent='0%';});
    $$('[data-trigger-fill]').forEach(n=>n.style.width='0%');
    $$('[data-trigger-value]').forEach(n=>n.textContent='0%');
    for(const id of ['lx','ly','rx','ry'])$(`#tester-${id}`).textContent='0.00';
    $('#tester-left-dot').style.transform='translate(0, 0)'; $('#tester-right-dot').style.transform='translate(0, 0)';
  }
  function pollGamepadsFrame() {
    if(!testerRunning)return;
    readTesterGamepads();
    testerFrame=requestAnimationFrame(pollGamepadsFrame);
  }
  function startGamepadTester() {
    if(typeof navigator.getGamepads!=='function'){
      testerStatus('Gamepad input is unavailable','Use a recent Edge or Chrome browser on localhost to read controller input.','error');
      $('#tester-toggle').disabled=true;return;
    }
    testerRunning=true;
    $('#tester-toggle').innerHTML='<span>■</span> Stop testing';
    testerStatus('Waiting for controller input','Keep this page focused, then press a controller button or move a stick.','scanning');
    readTesterGamepads();
    if(testerFrame!==null)cancelAnimationFrame(testerFrame);
    testerFrame=requestAnimationFrame(pollGamepadsFrame);
  }
  function stopGamepadTester() {
    testerRunning=false;
    if(testerFrame!==null)cancelAnimationFrame(testerFrame);
    testerFrame=null;
    $('#tester-toggle').innerHTML='<span>▶</span> Start testing';
    $('#tester-device').disabled=true;
    resetTesterIndicators();
    testerStatus('Tester is stopped','Open this page to start checking inputs, then press a button while it is focused.');
  }
  function toggleGamepadTester() {
    if(testerRunning)stopGamepadTester();else startGamepadTester();
  }
  function navigate(page) {
    const enteringTester=page==='tester'&&!$('#page-tester').classList.contains('active');
    $$('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===page));
    $$('.page').forEach(p=>p.classList.toggle('active',p.id===`page-${page}`));
    $('#page-title').textContent=({tuning:'Stick tuning',tester:'Gamepad tester',macros:'Macros & scripts',profiles:'Profiles'})[page];
    if(enteringTester&&!testerRunning)startGamepadTester();
    else if(page!=='tester'&&testerRunning)stopGamepadTester();
  }
  function currentAverage(key) { const vals=samples.slice(-12).map(s=>s[key]).filter(Number.isFinite); return vals.length?Math.round(vals.reduce((a,b)=>a+b,0)/vals.length):null; }
  function captureCenter() {
    if(!raw){toast('Connect the firmware bridge and move/settle the sticks to capture readings.', 'error');return;}
    let count=0;
    for(const a of AXES){const v=currentAverage(a.id);if(v!==null){axis(a.id).center=v;count++;}}
    if(count!==4){toast('Waiting for all four live axis readings.', 'error');return;}
    renderAxes(); persist(); toast('All four centre readings captured.', 'success');
  }
  function captureLimit(id, field) {
    if(!raw || !Number.isFinite(raw[id])){toast('Live axis readings require the firmware bridge.', 'error');return;}
    axis(id)[field]=Math.round(raw[id]);
    if(field==='min' && axis(id).min>=axis(id).center) axis(id).min=Math.max(0,axis(id).center-1);
    if(field==='max' && axis(id).max<=axis(id).center) axis(id).max=Math.min(4095,axis(id).center+1);
    renderAxes();persist();toast(`${id.toUpperCase()} ${field} captured at ${axis(id)[field]}.`,'success');
  }
  function restoreDefaults() { profile.axes=defaultAxes();raw=null;samples=[];renderAxes();persist();toast('Measured calibration defaults restored.','success'); }

  document.addEventListener('click', async e => {
    const nav=e.target.closest('[data-page]'); if(nav){navigate(nav.dataset.page);return;}
    if(e.target.closest('#tester-toggle')){toggleGamepadTester();return;}
    if(e.target.closest('#connect-btn')){await connect();return;}
    if(e.target.closest('#disconnect-btn')){if(device?.gatt?.connected)device.gatt.disconnect();return;}
    if(e.target.closest('#apply-config')){await applyConfig();return;}
    if(e.target.closest('#header-export')||e.target.closest('#profile-export')){downloadProfile();return;}
    if(e.target.closest('#new-macro')||e.target.closest('#empty-new-macro')){newMacro();return;}
    const card=e.target.closest('[data-macro-id]');if(card){selectedMacroId=card.dataset.macroId;renderMacroList();renderMacroEditor();return;}
    const add=e.target.closest('[data-add-step]');if(add){const m=selectedMacro();if(m&&m.steps.length<8){const t=add.dataset.addStep;m.steps.push(t==='button'?{type:t,button:'A',ms:100}:t==='stick'?{type:t,stick:'left',x:0,y:0,ms:100}:{type:t,ms:100});persist();renderMacroList();renderMacroEditor();}else toast('A sequence can contain up to 8 steps.','error');return;}
    const rem=e.target.closest('[data-remove-step]');if(rem){const m=selectedMacro();m.steps.splice(Number(rem.dataset.removeStep),1);persist();renderMacroList();renderMacroEditor();return;}
    if(e.target.closest('#run-macro')){await stopConfirm();return;}
    if(e.target.closest('#duplicate-macro')){const m=selectedMacro();if(m){const c=clone(m);c.id=crypto.randomUUID();c.name=`${m.name} copy`;profile.macros.push(c);selectedMacroId=c.id;persist();renderMacroList();renderMacroEditor();}return;}
    if(e.target.closest('#delete-macro')){const m=selectedMacro();if(m&&confirm(`Delete “${m.name}”?`)){profile.macros=profile.macros.filter(x=>x.id!==m.id);selectedMacroId=profile.macros[0]?.id||null;persist();renderMacroList();renderMacroEditor();}return;}
    const cap=e.target.closest('[data-capture]');if(cap){captureLimit(cap.dataset.axis,cap.dataset.capture);return;}
    if(e.target.closest('#capture-centres')){captureCenter();return;}
    if(e.target.closest('#restore-defaults')){restoreDefaults();return;}
    if(e.target.closest('#rename-profile')){const next=prompt('Profile name',profile.name);if(next?.trim()){profile.name=next.trim().slice(0,60);persist();toast('Profile renamed.','success');}return;}
    if(e.target.closest('#import-button')){$('#import-file').click();return;}
  });
  document.addEventListener('input',e=>{
    const t=e.target;
    if(t.dataset.axis&&t.dataset.field){const a=axis(t.dataset.axis),f=t.dataset.field;if(f==='invert')a[f]=t.checked;else a[f]=Number(t.value);if(f==='gain')t.nextElementSibling.value=`${Number(a.gain).toFixed(2)}×`;persist();renderTelemetry();return;}
    if(t.id==='macro-name'||(t.dataset.stepField&&t.tagName!=='SELECT')){updateMacroFromEditor(t);}
  });
  document.addEventListener('change',e=>{
    const t=e.target;if(t.dataset.axis&&t.dataset.field){const a=axis(t.dataset.axis),f=t.dataset.field;if(f==='invert')a[f]=t.checked;else a[f]=Number(t.value);if(['min','center','max'].includes(f))a[f]=Math.max(0,Math.min(4095,a[f]));if(f==='deadzone')a[f]=Math.max(0,Math.min(1200,a[f]));if(f==='min'&&a.min>=a.center)a.center=Math.min(4095,a.min+1);if(f==='center'){a.center=Math.max(a.min+1,Math.min(a.max-1,a.center));}if(f==='max'&&a.max<=a.center)a.center=Math.max(0,a.max-1);renderAxes();persist();return;}
    if(t.id==='tester-device'){const index=Number(t.value);if(Number.isInteger(index)){testerPadIndex=index;readTesterGamepads(index);}return;}
    if(t.id==='macro-repeat'||(t.dataset.stepField&&t.tagName==='SELECT')){updateMacroFromEditor(t);return;}
    if(t.id==='import-file'&&t.files?.[0]){const file=t.files[0];file.text().then(text=>{const parsed=JSON.parse(text);validProfile(parsed);profile={...parsed,name:String(parsed.name||'Imported profile').slice(0,60),macros:parsed.macros.map(m=>({...m,id:crypto.randomUUID()}))};selectedMacroId=profile.macros[0]?.id||null;renderAxes();persist();renderMacroList();renderMacroEditor();toast('Profile imported.','success');}).catch(err=>toast(err.message||'Could not read profile file.','error')).finally(()=>{t.value='';});}
  });
  window.addEventListener('gamepadconnected',e=>{if(testerRunning)readTesterGamepads(e.gamepad.index);});
  window.addEventListener('gamepaddisconnected',()=>{if(testerRunning)readTesterGamepads();});
  window.addEventListener('focus',()=>{if(testerRunning)readTesterGamepads();});
  document.addEventListener('visibilitychange',()=>{if(testerRunning&&document.visibilityState==='visible')readTesterGamepads();});
  if('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('/sw.js').catch(()=>{});
  renderAxes(); renderMacroList(); renderMacroEditor(); persist(); setConnection(false);
})();
