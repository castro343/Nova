import * as THREE from 'three';
import { GLTFLoader } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/meshopt_decoder.module.js';

const $ = s => document.querySelector(s);
const stage = $('#stage'), loading = $('#loading'), status = $('#status');
const message = $('#message'), mood = $('#mood'), mic = $('#mic');
const micLabel = $('#mic-label'), voiceSel = $('#voice'), speakBtn = $('#speak');
const stopBtn = $('#stop'), feedback = $('#feedback');
const speechMeter = $('#speech-meter'), faceMeter = $('#face-meter');
let scene, camera, renderer, avatar, face, morphs = {};
let avatarBaseY = 0;
const mouthTargets = Object.create(null);
const mouthMorphNames = ['jawOpen','mouthClose','mouthFunnel','mouthPucker','mouthSmileLeft','mouthSmileRight','mouthUpperUpLeft','mouthUpperUpRight','mouthLowerDownLeft','mouthLowerDownRight','mouthPressLeft','mouthPressRight','mouthStretchLeft','mouthStretchRight'];
let voices = [], recognition = null, speaking = false, wordStartedAt = 0;
let conversationHistory = [], finalTranscript = '', aiBusy = false;
let activeWord = '', visemeSequence = [], visemeDuration = 115;
let pointer = null, targetRotation = 0, currentRotation = 0;
let blinkAt = 2.5, blinkValue = 0, blinkDirection = 0;
let speechFallback = false, fallbackStart = 0, fallbackText = '';
const clock = new THREE.Clock();

function setStatus(text) { status.textContent = text.toUpperCase(); }
function setFeedback(text) { feedback.textContent = text; }
function setMeter(el, value) { if (el) el.style.width = Math.max(0, Math.min(100, value)) + '%'; }

function initScene() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x091725);
  camera = new THREE.PerspectiveCamera(35, stage.clientWidth / stage.clientHeight, .1, 100);
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(stage.clientWidth, stage.clientHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  stage.appendChild(renderer.domElement);

  scene.add(new THREE.HemisphereLight(0xb8e8ff, 0x172338, 2.0));
  const key = new THREE.DirectionalLight(0xe6f5ff, 2.3);
  key.position.set(2.5, 3.5, 4); scene.add(key);
  const fill = new THREE.DirectionalLight(0x48d9e9, 1.15);
  fill.position.set(-3, 1, 2); scene.add(fill);
  const rim = new THREE.PointLight(0x318db7, 1.6, 8);
  rim.position.set(0, 1.2, -2); scene.add(rim);

  const ktx2 = new KTX2Loader()
    .setTranscoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/basis/')
    .detectSupport(renderer);
  const loader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  loader.load(
    'https://cdn.jsdelivr.net/gh/mrdoob/three.js@dev/examples/models/gltf/facecap.glb',
    gltf => {
      avatar = gltf.scene;
      // Keep the model at a sensible scale, then center and frame its actual bounds.
      avatar.position.set(0, 0, 0);
      avatar.scale.setScalar(1.45);
      avatar.rotation.y = 0;
      avatar.traverse(node => {
        if (!node.isMesh || !node.morphTargetDictionary || !node.morphTargetInfluences) return;
        face = node;
        morphs = node.morphTargetDictionary;
        node.frustumCulled = false;
      });
      const bounds = new THREE.Box3().setFromObject(avatar);
      const center = bounds.getCenter(new THREE.Vector3());
      avatar.position.sub(center);
      avatarBaseY = avatar.position.y;
      scene.add(avatar);
      fitAvatarToStage();
      loading.style.display = 'none';
      setStatus('AVATAR ONLINE');
      mood.textContent = 'READY TO CONNECT';
      setFeedback('NOVA is ready when you are.');
    },
    undefined,
    error => {
      console.error('NOVA model failed to load', error);
      loading.innerHTML = '<strong>MODEL CONNECTION INTERRUPTED</strong><small>Check your connection and refresh to retry.</small>';
      setStatus('MODEL OFFLINE');
    }
  );
  renderer.domElement.addEventListener('pointerdown', e => { pointer = { x: e.clientX, rotation: targetRotation }; renderer.domElement.setPointerCapture(e.pointerId); });
  renderer.domElement.addEventListener('pointermove', e => { if (pointer) targetRotation = pointer.rotation + (e.clientX - pointer.x) * .006; });
  renderer.domElement.addEventListener('pointerup', () => { pointer = null; });
  renderer.domElement.addEventListener('pointercancel', () => { pointer = null; });
  window.addEventListener('resize', resize, { passive: true });
  animate();
}

function fitAvatarToStage() {
  if (!avatar || !camera) return;
  const bounds = new THREE.Box3().setFromObject(avatar);
  const size = bounds.getSize(new THREE.Vector3());
  const verticalFov = THREE.MathUtils.degToRad(camera.fov);
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * camera.aspect);
  const fitHeight = (size.y / 2) / Math.tan(verticalFov / 2);
  const fitWidth = (size.x / 2) / Math.tan(horizontalFov / 2);
  const depth = size.z / 2;
  const distance = Math.max(fitHeight, fitWidth) * 1.18 + depth;
  camera.position.set(0, 0, Math.max(2.2, distance));
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
}

function resize() {
  if (!renderer) return;
  const w = Math.max(1, stage.clientWidth), h = Math.max(1, stage.clientHeight);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  fitAvatarToStage();
  renderer.setSize(w, h);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
}

function morph(name, value) {
  if (!face) return;
  const key = Object.keys(morphs).find(k => k.toLowerCase() === name.toLowerCase());
  if (key !== undefined) mouthTargets[morphs[key]] = value;
}
function smoothMouth(delta) {
  if (!face) return;
  const blend = 1 - Math.exp(-delta * 15);
  for (const name of mouthMorphNames) {
    const key = Object.keys(morphs).find(k => k.toLowerCase() === name.toLowerCase());
    if (key === undefined) continue;
    const index = morphs[key];
    const current = face.morphTargetInfluences[index] || 0;
    const target = mouthTargets[index] || 0;
    face.morphTargetInfluences[index] = THREE.MathUtils.lerp(current, target, blend);
  }
}
function morphAny(names, value) {
  for (const name of names) {
    const key = Object.keys(morphs).find(k => k.toLowerCase() === name.toLowerCase());
    if (key !== undefined) { face.morphTargetInfluences[morphs[key]] = value; return; }
  }
}
function resetMouth() {
  ['jawOpen','mouthClose','mouthFunnel','mouthPucker','mouthSmileLeft','mouthSmileRight',
   'mouthUpperUpLeft','mouthUpperUpRight','mouthLowerDownLeft','mouthLowerDownRight',
   'mouthPressLeft','mouthPressRight','mouthStretchLeft','mouthStretchRight'].forEach(n => morph(n, 0));
}
function applyViseme(type, amount = 1) {
  resetMouth();
  const a = Math.max(0, Math.min(1, amount));
  if (type === 'closed') { morph('mouthClose', .82 * a); morph('mouthPressLeft', .18 * a); morph('mouthPressRight', .18 * a); }
  else if (type === 'open') { morph('jawOpen', .62 * a); morph('mouthLowerDownLeft', .25 * a); morph('mouthLowerDownRight', .25 * a); }
  else if (type === 'wide') { morph('jawOpen', .22 * a); morph('mouthSmileLeft', .23 * a); morph('mouthSmileRight', .23 * a); morph('mouthStretchLeft', .18 * a); morph('mouthStretchRight', .18 * a); }
  else if (type === 'round') { morph('jawOpen', .24 * a); morph('mouthFunnel', .85 * a); }
  else if (type === 'pucker') { morph('mouthPucker', .9 * a); morph('jawOpen', .08 * a); }
  else if (type === 'teeth') { morph('jawOpen', .14 * a); morph('mouthUpperUpLeft', .22 * a); morph('mouthUpperUpRight', .22 * a); }
  else { morph('jawOpen', .12 * a); }
}
function charViseme(char) {
  const c = char.toLowerCase();
  if ('mbp'.includes(c)) return 'closed';
  if ('fv'.includes(c)) return 'teeth';
  if ('ouqw'.includes(c)) return 'round';
  if ('w'.includes(c)) return 'pucker';
  if ('aiey'.includes(c)) return 'wide';
  if ('ao'.includes(c)) return 'open';
  if (' .,!?;:'.includes(c)) return 'closed';
  return 'neutral';
}
function prepareWord(word) {
  activeWord = (word || '').replace(/[^a-z']/gi, '');
  visemeSequence = [...activeWord].map((char, i) => ({ type: charViseme(char), at: i * visemeDuration }));
  wordStartedAt = performance.now();
}
function animateWord(now) {
  if (!visemeSequence.length) return;
  const elapsed = now - wordStartedAt;
  let selected = null;
  for (const item of visemeSequence) { if (item.at <= elapsed) selected = item; else break; }
  const current = selected || visemeSequence[0];
  const fade = Math.min(1, Math.max(.25, 1 - Math.max(0, elapsed - current.at - visemeDuration * .65) / 90));
  applyViseme(current.type, fade);
  setMeter(speechMeter, 38 + Math.min(62, activeWord.length * 9));
  setMeter(faceMeter, 55 + Math.sin(now / 90) * 20);
}

function loadVoices() {
  if (!('speechSynthesis' in window)) {
    voiceSel.innerHTML = '<option value="">Speech synthesis unavailable</option>';
    speakBtn.disabled = true; setFeedback('This browser does not support speech synthesis.'); return;
  }
  voices = speechSynthesis.getVoices();
  const previous = voiceSel.value;
  voiceSel.innerHTML = '';
  const sorted = [...voices].sort((a, b) => {
    const ae = a.lang?.toLowerCase().startsWith('en') ? 0 : 1;
    const be = b.lang?.toLowerCase().startsWith('en') ? 0 : 1;
    return ae - be || a.name.localeCompare(b.name);
  });
  sorted.forEach(v => {
    const option = document.createElement('option');
    option.value = v.name; option.textContent = v.name + ' — ' + v.lang;
    voiceSel.appendChild(option);
  });
  if (previous && sorted.some(v => v.name === previous)) voiceSel.value = previous;
  else {
    const preferred = sorted.find(v => /natural|google|microsoft|english/i.test(v.name) && v.lang?.startsWith('en')) || sorted.find(v => v.lang?.startsWith('en'));
    if (preferred) voiceSel.value = preferred.name;
  }
}
if ('speechSynthesis' in window) {
  loadVoices();
  speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
  window.speechSynthesis.onvoiceschanged = loadVoices;
}

function speak(textOverride) {
  const text = (typeof textOverride === 'string' ? textOverride : message.value).trim();
  if (!text || !('speechSynthesis' in window)) return;
  stopSpeech();
  const utterance = new SpeechSynthesisUtterance(text);
  const voice = voices.find(v => v.name === voiceSel.value);
  if (voice) { utterance.voice = voice; utterance.lang = voice.lang; }
  utterance.rate = 0.96; utterance.pitch = 1.0; utterance.volume = 1;
  speaking = true; speechFallback = true; fallbackStart = performance.now(); fallbackText = text;
  setStatus('SPEAKING'); mood.textContent = 'EXPRESSING'; setFeedback('NOVA is speaking…');
  speakBtn.classList.add('is-speaking'); stopBtn.disabled = false;
  utterance.onstart = () => { speaking = true; };
  utterance.onboundary = event => {
    if (event.name !== 'word' && typeof event.charIndex !== 'number') return;
    const start = Math.max(0, event.charIndex || 0);
    const remaining = text.slice(start);
    const match = remaining.match(/^[\s\p{L}\p{N}'’-]*/u);
    const word = (match?.[0] || '').trim().split(/\s+/)[0] || remaining.split(/\s+/)[0] || '';
    if (word) { speechFallback = false; prepareWord(word); }
  };
  utterance.onend = () => finishSpeech();
  utterance.onerror = event => { if (event.error !== 'canceled' && event.error !== 'interrupted') setFeedback('Speech could not complete: ' + event.error); finishSpeech(); };
  speechSynthesis.speak(utterance);
}
function finishSpeech() {
  speaking = false; speechFallback = false; visemeSequence = []; activeWord = '';
  resetMouth(); setMeter(speechMeter, 0); setMeter(faceMeter, 0);
  setStatus('AVATAR ONLINE'); mood.textContent = 'READY TO CONNECT';
  setFeedback('NOVA is ready for your next message.');
  speakBtn.classList.remove('is-speaking'); stopBtn.disabled = true;
}
function stopSpeech() {
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  finishSpeech();
}

async function sendToAI(userText) {
  const clean = (userText || '').trim();
  if (!clean || aiBusy) return;
  aiBusy = true; stopSpeech(); setStatus('THINKING'); mood.textContent = 'PROCESSING'; setFeedback('NOVA is thinking…');
  conversationHistory.push({role:'user',content:clean}); conversationHistory = conversationHistory.slice(-12);
  try {
    const response = await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:conversationHistory})});
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(data.error || 'Conversation service unavailable.');
    const reply = (data.reply || '').trim(); if (!reply) throw new Error('NOVA returned an empty response.');
    conversationHistory.push({role:'assistant',content:reply}); conversationHistory = conversationHistory.slice(-12);
    message.value = reply; updateCount(); setFeedback('NOVA: ' + reply); mood.textContent = 'RESPONDING'; aiBusy = false; speak(reply);
  } catch (error) { console.error('NOVA conversation error:',error); aiBusy = false; setStatus('CONNECTION ISSUE'); mood.textContent = 'READY TO RETRY'; setFeedback(error.message || 'NOVA could not connect.'); }
}

function startMic() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) { setFeedback('Microphone transcription is not supported in this browser. Try Chrome.'); return; }
  if (recognition) { recognition.stop(); recognition = null; mic.classList.remove('recording'); return; }
  recognition = new SpeechRecognition();
  recognition.lang = voiceSel.selectedOptions[0]?.textContent.split(' — ').pop() || 'en-US';
  recognition.interimResults = true; recognition.continuous = false;
  finalTranscript = '';
  recognition.onstart = () => { mic.classList.add('recording'); setStatus('LISTENING'); mood.textContent = 'I AM LISTENING'; setFeedback('Listening… speak naturally.'); };
  recognition.onresult = event => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) { const phrase = event.results[i][0].transcript; if (event.results[i].isFinal) finalTranscript += phrase + ' '; else interim += phrase; }
    message.value = (finalTranscript + interim).trim().slice(0,500); updateCount();
    if (finalTranscript.trim()) setFeedback('Got it. NOVA is preparing your reply…');
  };
  recognition.onerror = event => setFeedback('Microphone issue: ' + event.error);
  recognition.onend = () => { mic.classList.remove('recording'); recognition = null; const spoken = finalTranscript.trim(); finalTranscript = ''; if (spoken) sendToAI(spoken); else if (!aiBusy && !speaking) { setStatus('AVATAR ONLINE'); mood.textContent = 'READY TO CONNECT'; } };
  try { recognition.start(); } catch (e) { setFeedback('Could not start microphone. Please try again.'); }
}
function updateCount() { $('#char-count').textContent = message.value.length + ' / 500'; }

function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), .05), now = performance.now();
  smoothMouth(delta);
  currentRotation += (targetRotation - currentRotation) * Math.min(1, delta * 5);
  if (avatar) {
    avatar.rotation.y = currentRotation + Math.sin(now / 4300) * .035;
    avatar.position.y = avatarBaseY + Math.sin(now / 1600) * .018;
  }
  if (speaking) {
    if (visemeSequence.length) animateWord(now);
    else if (speechFallback) {
      const elapsed = now - fallbackStart;
      const idx = Math.floor(elapsed / 95) % Math.max(1, fallbackText.length);
      applyViseme(charViseme(fallbackText[idx] || ' '), .65 + Math.sin(now / 55) * .25);
      setMeter(speechMeter, 35 + Math.abs(Math.sin(now / 170)) * 65);
      setMeter(faceMeter, 40 + Math.abs(Math.sin(now / 120)) * 55);
    }
  } else if (face) {
    resetMouth(); setMeter(speechMeter, 0); setMeter(faceMeter, 0);
  }
  if (face) {
    if (now / 1000 > blinkAt && blinkDirection === 0) blinkDirection = 1;
    if (blinkDirection) {
      blinkValue += (blinkDirection === 1 ? 1 : -1) * delta * 9;
      if (blinkValue >= 1) { blinkValue = 1; blinkDirection = -1; }
      if (blinkValue <= 0) { blinkValue = 0; blinkDirection = 0; blinkAt = now / 1000 + 2.2 + Math.random() * 3.2; }
      morphAny(['eyeBlinkLeft'], blinkValue); morphAny(['eyeBlinkRight'], blinkValue);
    }
  }
  renderer.render(scene, camera);
}

speakBtn.addEventListener('click', speak);
stopBtn.addEventListener('click', stopSpeech);
mic.addEventListener('click', startMic);
message.addEventListener('input', updateCount);
message.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); speak(); } });
$('#settings-toggle').addEventListener('click', () => { voiceSel.focus(); setFeedback('Choose a voice profile below.'); });
initScene();
updateCount();
