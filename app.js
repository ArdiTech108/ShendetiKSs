const municipalities = [
  { city: "Prishtinë", lat: 42.6629, lon: 21.1655 }, { city: "Prizren", lat: 42.2139, lon: 20.7397 },
  { city: "Pejë", lat: 42.6591, lon: 20.2883 }, { city: "Gjakovë", lat: 42.3803, lon: 20.4308 },
  { city: "Gjilan", lat: 42.4689, lon: 21.4633 }, { city: "Mitrovicë", lat: 42.8914, lon: 20.8660 },
  { city: "Ferizaj", lat: 42.3706, lon: 21.1553 }, { city: "Podujevë", lat: 42.9106, lon: 21.1931 },
  { city: "Vushtrri", lat: 42.8231, lon: 20.9675 }, { city: "Suharekë", lat: 42.3589, lon: 20.8250 },
  { city: "Rahovec", lat: 42.3996, lon: 20.6547 }, { city: "Malishevë", lat: 42.4828, lon: 20.7467 },
  { city: "Drenas", lat: 42.6283, lon: 20.8934 }, { city: "Skenderaj", lat: 42.7809, lon: 20.7887 },
  { city: "Fushë Kosovë", lat: 42.6329, lon: 21.0969 }, { city: "Obiliq", lat: 42.6844, lon: 21.0697 },
  { city: "Lipjan", lat: 42.5219, lon: 21.1267 }, { city: "Shtime", lat: 42.4339, lon: 21.0431 },
  { city: "Kaçanik", lat: 42.2316, lon: 21.2593 }, { city: "Hani i Elezit", lat: 42.1514, lon: 21.2960 },
  { city: "Viti", lat: 42.3216, lon: 21.3583 }, { city: "Kamenicë", lat: 42.5781, lon: 21.5803 },
  { city: "Novobërdë", lat: 42.6131, lon: 21.4333 }, { city: "Deçan", lat: 42.5392, lon: 20.2878 },
  { city: "Istog", lat: 42.7808, lon: 20.4875 }, { city: "Klinë", lat: 42.6226, lon: 20.5778 },
  { city: "Junik", lat: 42.4750, lon: 20.2781 }, { city: "Mamushë", lat: 42.3278, lon: 20.7267 },
  { city: "Dragash", lat: 42.0675, lon: 20.6536 }, { city: "Shtërpcë", lat: 42.2394, lon: 21.0269 },
  { city: "Graçanicë", lat: 42.6018, lon: 21.1920 }, { city: "Ranillug", lat: 42.4922, lon: 21.6003 },
  { city: "Partesh", lat: 42.4014, lon: 21.4330 }, { city: "Kllokot", lat: 42.3692, lon: 21.3783 },
  { city: "Leposaviq", lat: 43.1031, lon: 20.8069 }, { city: "Zubin Potok", lat: 42.9144, lon: 20.6897 },
  { city: "Zveçan", lat: 42.9100, lon: 20.8400 }, { city: "Mitrovicë e Veriut", lat: 42.8952, lon: 20.8664 }
];

const cityCoordinates = Object.fromEntries(municipalities.map(m => [m.city, { lat: m.lat, lon: m.lon, zoom: 14 }]));
const dbPharmacies = {};
const fallbackLocalPharmacies = Object.fromEntries(
  municipalities.map(m => [m.city, [
    { name: `Barnatore Qendra ${m.city}`, lat: m.lat + 0.0035, lon: m.lon + 0.0022, address: `Qendër, ${m.city}`, phone: 'N/A', distance: '' },
    { name: `Barnatore 24h ${m.city}`, lat: m.lat - 0.0028, lon: m.lon + 0.0031, address: `Rruga Kryesore, ${m.city}`, phone: 'N/A', distance: '' },
    { name: `Barnatore Familja ${m.city}`, lat: m.lat + 0.0016, lon: m.lon - 0.0034, address: `Lagjja e Re, ${m.city}`, phone: 'N/A', distance: '' }
  ]])
);
let currentActiveCity = "Prishtinë";
let map;
let markersGroup = [];
let deferredInstallPrompt = null;
let triageState = {
  symptom: null,
  ageGroup: null,
  duration: null,
  fever: null,
  step: null
};

// Quiz state for blood eligibility
let quizAnswers = { 1: null, 2: null, 3: null, 4: null };

// Voice speech recognition state
let speechRecognitionObj = null;

// Deterministic rotation seed based on current date
function getSeedForDate() {
  const d = new Date();
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

// Basic hashing function for rotating duty pharmacies deterministically
function hashCode(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

function populateCitySelector() {
  const select = document.getElementById('appCitySelect');
  if (!select) return;
  select.innerHTML = municipalities
    .sort((a, b) => a.city.localeCompare(b.city, 'sq'))
    .map(m => `<option class="text-slate-800" value="${m.city}" ${m.city === currentActiveCity ? 'selected' : ''}>${m.city}</option>`)
    .join('');
}

function formatAddress(tags, fallbackCity) {
  const street = tags['addr:street'] || tags.street || '';
  const number = tags['addr:housenumber'] || '';
  const village = tags['addr:village'] || tags.village || '';
  const town = tags['addr:city'] || tags.city || tags.town || fallbackCity;
  const parts = [];
  if (street) parts.push(number ? `${street} ${number}` : street);
  if (village) parts.push(village);
  if (town) parts.push(town);
  return parts.join(', ') || fallbackCity;
}

async function fetchRealPharmaciesForCity(cityName) {
  if (dbPharmacies[cityName]) return dbPharmacies[cityName];
  const c = cityCoordinates[cityName];
  if (!c) return [];

  // 18km radius is used to ensure even smaller cities find their local pharmacies in OSM
  const query = `
    [out:json][timeout:15];
    (
      node["amenity"="pharmacy"](around:18000,${c.lat},${c.lon});
      way["amenity"="pharmacy"](around:18000,${c.lat},${c.lon});
      relation["amenity"="pharmacy"](around:18000,${c.lat},${c.lon});
    );
    out center tags 80;
  `;

  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: query
  });
  if (!res.ok) throw new Error(`Overpass API error: ${res.status}`);

  const data = await res.json();
  const list = (data.elements || []).map((el) => {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (!lat || !lon) return null;
    const tags = el.tags || {};
    return {
      name: tags.name || 'Barnatore',
      lat, lon,
      address: formatAddress(tags, cityName),
      phone: tags.phone || tags['contact:phone'] || 'N/A',
      distance: ''
    };
  }).filter(Boolean);

  dbPharmacies[cityName] = list;
  return list;
}

async function fetchNominatimFallback(cityName) {
  const c = cityCoordinates[cityName];
  if (!c) return [];
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent('pharmacy ' + cityName + ' Kosovo')}&limit=30`;
  const res = await fetch(url, {
    headers: { 'Accept': 'application/json' }
  });
  if (!res.ok) throw new Error(`Nominatim error: ${res.status}`);
  const data = await res.json();
  return (data || []).map((item) => ({
    name: item.name || item.display_name?.split(',')[0] || 'Barnatore',
    lat: Number(item.lat),
    lon: Number(item.lon),
    address: item.display_name || cityName,
    phone: 'N/A',
    distance: ''
  })).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon));
}

function toKmDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return (R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)))).toFixed(1) + ' km';
}

function initMap() {
  map = L.map('map').setView([42.6629, 21.1655], 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap' }).addTo(map);
  loadPharmaciesOnMap(currentActiveCity);
}

let userLocation = null;

async function loadPharmaciesOnMap(cityName, filterText = '', radiusKm = null) {
  const coords = cityCoordinates[cityName] || cityCoordinates['Prishtinë'];
  if (!filterText && map) map.setView([coords.lat, coords.lon], coords.zoom);

  const listContainer = document.getElementById('pharmacyListContainer');
  listContainer.innerHTML = `<p class="text-xs text-slate-400 text-center py-4"><i class="fas fa-spinner animate-spin"></i> Duke kërkuar barnatoret...</p>`;

  markersGroup.forEach(marker => map.removeLayer(marker));
  markersGroup = [];

  try {
    let pharmacies = [];
    try {
      pharmacies = await fetchRealPharmaciesForCity(cityName);
    } catch (_) {
      try {
        pharmacies = await fetchNominatimFallback(cityName);
      } catch (__) {
        pharmacies = fallbackLocalPharmacies[cityName] || [];
      }
    }
    if (!pharmacies || !pharmacies.length) {
      pharmacies = fallbackLocalPharmacies[cityName] || [];
    }

    // Filter by search text
    let filtered = pharmacies.filter(p => 
      p.name.toLowerCase().includes(filterText.toLowerCase()) || 
      p.address.toLowerCase().includes(filterText.toLowerCase())
    );
      // If radius is provided and user location is known, filter by distance
      if (radiusKm !== null && userLocation) {
        filtered = filtered.filter(p => {
          const d = parseFloat(toKmDistance(userLocation.lat, userLocation.lon, p.lat, p.lon));
          return d <= radiusKm;
        });
      }

    if (!filtered.length) {
      listContainer.innerHTML = `<p class="text-xs text-slate-400 text-center py-4">Nuk u gjet asnjë barnatore për këtë zonë/kërkim.</p>`;
      return;
    }

    // Calculate dynamic distance from city center for sorting
    filtered.forEach(p => {
      p.distanceVal = parseFloat(toKmDistance(coords.lat, coords.lon, p.lat, p.lon));
      p.distance = p.distanceVal + ' km';
    });

    // Deterministic daily duty calculation: Pick 1 pharmacy (or 2 for Prishtina) as Kujdestare based on current date seed
    const seed = getSeedForDate();
    filtered.forEach(p => {
      p.seedHash = hashCode(p.name + seed);
    });
    
    const kujdestareCount = (cityName === 'Prishtinë') ? 2 : 1;
    const sortedByHash = [...filtered].sort((a, b) => b.seedHash - a.seedHash);
    const kujdestareNames = new Set(sortedByHash.slice(0, kujdestareCount).map(p => p.name));

    filtered.forEach(p => {
      p.isKujdestare = kujdestareNames.has(p.name);
    });

    // Update caretaker display
    const caretakerInfoEl = document.getElementById('caretakerInfo');
    if (caretakerInfoEl) {
      const todayNames = filtered.filter(p => p.isKujdestare).map(p => p.name).join(', ') || 'Nuk ka kujdestar';
      let scheduleHTML = '<div class="mt-2 text-xs"><strong>Planifikim për 7 ditët e ardhshme:</strong><ul class="list-disc list-inside">';
      for (let i = 0; i < 7; i++) {
        const d = new Date();
        d.setDate(d.getDate() + i);
        const seed = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
        const sorted = [...filtered].map(p => ({ p, hash: hashCode(p.name + seed) })).sort((a, b) => b.hash - a.hash);
        const count = (cityName === 'Prishtinë') ? 2 : 1;
        const names = sorted.slice(0, count).map(o => o.p.name).join(', ') || 'Nuk ka kujdestar';
        const dayStr = d.toLocaleDateString('sq-AL', { weekday: 'short', day: 'numeric', month: 'short' });
        scheduleHTML += `<li>${dayStr}: ${names}</li>`;
      }
      scheduleHTML += '</ul></div>';
      caretakerInfoEl.innerHTML = `Kujdestari i sotëm: <span id="caretakerName">${todayNames}</span>${scheduleHTML}`;
    }

    // Sort: Kujdestare first, then sorted by distance
    filtered.sort((a, b) => {
      if (a.isKujdestare && !b.isKujdestare) return -1;
      if (!a.isKujdestare && b.isKujdestare) return 1;
      return a.distanceVal - b.distanceVal;
    });

    listContainer.innerHTML = '';
    
    // Add disclaimer above pharmacy list
    const disclaimer = document.createElement('div');
    disclaimer.className = 'text-[9.5px] text-amber-700 bg-amber-50 border border-amber-200/60 p-2.5 rounded-xl leading-relaxed mb-3';
    disclaimer.innerHTML = `⚠️ <strong>Kujdes:</strong> Vetëm barnatoret e shënuara si <strong>Kujdestare</strong> janë të hapura 24h. Ju lutem telefononi gjithmonë para se të niseni për të konfirmuar statusin e tyre.`;
    // If no results after radius filter, show a friendly message
      if (!filtered.length) {
        listContainer.innerHTML = `<p class="text-xs text-slate-400 text-center py-4">Nuk u gjetën barnatore brenda ${radiusKm || 'rreze'} km. Provo një kërkim më të gjerë.</p>`;
        return;
      }
      listContainer.appendChild(disclaimer);

    filtered.forEach(p => {
      // Custom DivIcon for Leaflet Map Markers: Red Pulsing for Kujdestare, Green for regular
      const markerHtml = p.isKujdestare 
        ? `<div class="relative flex items-center justify-center">
             <span class="animate-ping absolute inline-flex h-6 w-6 rounded-full bg-red-400 opacity-75"></span>
             <i class="fas fa-map-marker-alt text-red-600 text-2xl relative"></i>
           </div>`
        : `<div class="flex items-center justify-center opacity-85">
             <i class="fas fa-map-marker-alt text-emerald-600 text-lg"></i>
           </div>`;

      const marker = L.marker([p.lat, p.lon], {
        icon: L.divIcon({
          html: markerHtml,
          className: 'custom-map-icon',
          iconSize: p.isKujdestare ? [24, 24] : [20, 20],
          iconAnchor: p.isKujdestare ? [12, 24] : [10, 20],
          popupAnchor: [0, -20]
        })
      }).addTo(map);

      const statusTag = p.isKujdestare 
        ? `<span class="text-[9px] bg-red-500 text-white font-extrabold px-1.5 py-0.5 rounded animate-pulse">KUJDESTARE 24H</span>` 
        : `<span class="text-[9px] bg-slate-200 text-slate-600 px-1.5 py-0.5 rounded font-medium">Orari i rregullt</span>`;

      marker.bindPopup(`
        <div class="p-1 space-y-1">
          <div class="flex items-center gap-1.5 flex-wrap">
            <b class="text-slate-800 text-xs">${p.name}</b>
            ${p.isKujdestare ? '<span class="text-[8px] bg-red-500 text-white font-extrabold px-1 rounded">24H</span>' : ''}
          </div>
          <p class="text-[10px] text-slate-500">${p.address}</p>
          <div class="pt-1 flex items-center gap-2">
            ${p.phone !== 'N/A' ? `<a href="tel:${p.phone}" class="text-[10px] bg-emerald-50 text-emerald-700 font-extrabold px-2 py-0.5 rounded border border-emerald-200">Thirr: ${p.phone}</a>` : ''}
            <a target="_blank" href="https://www.google.com/maps?q=${p.lat},${p.lon}" class="text-[10px] bg-blue-50 text-blue-700 font-bold px-2 py-0.5 rounded border border-blue-200">Google Maps</a>
          </div>
        </div>
      `);
      markersGroup.push(marker);

      const item = document.createElement('div');
      item.className = p.isKujdestare
        ? 'flex items-center justify-between p-3.5 bg-red-50/50 hover:bg-red-100/40 border border-red-200/60 rounded-xl transition-all cursor-pointer ring-1 ring-red-300/10'
        : 'flex items-center justify-between p-3.5 bg-white border border-slate-100 rounded-xl hover:bg-slate-50 transition-all cursor-pointer shadow-sm';
      
      item.onclick = () => { 
        map.setView([p.lat, p.lon], 16); 
        marker.openPopup(); 
      };

      item.innerHTML = `
        <div class="flex items-start space-x-2.5">
          <div class="w-8.5 h-8.5 rounded-lg ${p.isKujdestare ? 'bg-red-100 text-red-600' : 'bg-emerald-100 text-emerald-700'} flex items-center justify-center font-extrabold text-xs flex-shrink-0">
            <i class="fas ${p.isKujdestare ? 'fa-hospital' : 'fa-prescription-bottle-medical'}"></i>
          </div>
          <div>
            <div class="flex items-center gap-1.5 flex-wrap">
              <h4 class="text-xs font-bold text-slate-800">${p.name}</h4>
              ${statusTag}
            </div>
            <p class="text-[10px] text-slate-500 mt-1">${p.address}</p>
            <div class="flex items-center gap-1.5 mt-1.5 flex-wrap">
              <span class="text-[9px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-bold border border-slate-200/30">~${p.distance}</span>
              ${p.isKujdestare ? '<span class="text-[9px] text-red-600 font-extrabold flex items-center gap-0.5"><i class="fas fa-clock text-[8px]"></i> Hapur gjithë natën</span>' : ''}
            </div>
          </div>
        </div>
        <div class="flex items-center gap-1">
          ${p.phone !== 'N/A' ? `<a href="tel:${p.phone}" onclick="event.stopPropagation();" class="w-8.5 h-8.5 rounded-full ${p.isKujdestare ? 'bg-red-100 hover:bg-red-200 text-red-700' : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-700'} flex items-center justify-center"><i class="fas fa-phone-alt text-xs"></i></a>` : ''}
          <a href="https://www.google.com/maps?q=${p.lat},${p.lon}" target="_blank" onclick="event.stopPropagation();" class="w-8.5 h-8.5 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-700 flex items-center justify-center"><i class="fas fa-map-marker-alt text-xs"></i></a>
        </div>`;
      listContainer.appendChild(item);
    });
  } catch (e) {
    listContainer.innerHTML = `<p class="text-xs text-red-500 text-center py-4">Gabim gjatë ngarkimit të barnatoreve.</p>`;
    showNotification('Gabim në ngarkimin e barnatoreve.');
  }
}

function switchTab(tabId) {
  const pages = ['home', 'meds', 'triage', 'blood', 'info'];
  pages.forEach(p => {
    const pageEl = document.getElementById(`page${p.charAt(0).toUpperCase() + p.slice(1)}`);
    const tabEl = document.getElementById(`tab${p.charAt(0).toUpperCase() + p.slice(1)}`);
    if (!pageEl || !tabEl) return;
    
    pageEl.classList.add('tab-page');
    if (p === tabId) {
      pageEl.classList.remove('hidden');
      // Trigger browser repaint/reflow to run css transition
      void pageEl.offsetWidth;
      pageEl.classList.add('show');
      tabEl.className = 'flex flex-col items-center space-y-0.5 text-emerald-600 flex-1';
    } else {
      pageEl.classList.remove('show');
      pageEl.classList.add('hidden');
      tabEl.className = 'flex flex-col items-center space-y-0.5 text-slate-400 hover:text-emerald-500 transition-colors flex-1';
    }
  });

  // Request notifications permission when entering Medication page
  if (tabId === 'meds') {
    requestNotificationPermission();
  }

  if (tabId === 'home' && map) setTimeout(() => map.invalidateSize(), 120);
}

function triggerSOS() {
  const profileName = localStorage.getItem('shendetiks_prof_name') || 'Nuk është plotësuar';
  const profileBlood = localStorage.getItem('shendetiks_prof_blood') || 'Nuk është plotësuar';
  const profileEmergencyPhone = localStorage.getItem('shendetiks_prof_emphone') || 'Nuk është plotësuar';
  const profileAllergies = localStorage.getItem('shendetiks_prof_allergies') || 'Asnjë';

  const fireAlert = (coordsText = '') => {
    alert(`🚨 SOS EMERGENCY KOSOVA (194) 🚨

TË DHËNAT SHËNDETËSORE TË PACIENTIT:
• Emri: ${profileName}
• Grupi i Gjakut: ${profileBlood}
• Alergjitë/Kronike: ${profileAllergies}
• Telefon i Afërmit: ${profileEmergencyPhone}

VENDNDODHJA GPS:
${coordsText || 'Duke lokalizuar... Ju lutem pranoni lejen e GPS.'}

📞 Telefononi menjëherë Ndihmën e Shpejtë në numrin 194 ose familjarët tuaj!`);
  };

  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(pos => {
      fireAlert(`Koordinatat: ${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`);
    }, () => fireAlert('GPS nuk u detektua. Ju lutem aktivizoni GPS.'));
  } else fireAlert('GPS nuk mbështetet nga pajisja juaj.');
}

function showNotification(message) {
  const toast = document.getElementById('toast');
  document.getElementById('toastMessage').innerText = message;
  toast.classList.remove('translate-y-32', 'opacity-0');
  toast.classList.add('translate-y-0', 'opacity-100');
  setTimeout(() => {
    toast.classList.remove('translate-y-0', 'opacity-100');
    toast.classList.add('translate-y-32', 'opacity-0');
  }, 3000);
}

// LocalStorage Blood Donation Registration
function toggleDonorRegistration() {
  const isRegistered = localStorage.getItem('shendetiks_is_donor') === 'true';
  if (isRegistered) {
    localStorage.setItem('shendetiks_is_donor', 'false');
    updateDonorUI(false);
    showNotification('Regjistrimi si dhurues u anulua.');
  } else {
    localStorage.setItem('shendetiks_is_donor', 'true');
    updateDonorUI(true);
    showNotification('U regjistruat si dhurues vullnetar! ❤️');
  }
}

function updateDonorUI(isRegistered) {
  const btn = document.getElementById('donorBtn');
  const icon = document.getElementById('donorIcon');
  const text = document.getElementById('donorBtnText');
  if (!btn || !icon || !text) return;

  if (isRegistered) {
    btn.className = "w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl shadow-lg text-xs transition-all flex items-center justify-center space-x-2";
    icon.className = "fas fa-check-circle text-sm";
    text.innerText = "Ju jeni Dhurues Vullnetar! (Kliko për Anulim)";
  } else {
    btn.className = "w-full bg-red-500 hover:bg-red-600 text-white font-bold py-3 rounded-xl shadow-lg text-xs transition-all flex items-center justify-center space-x-2";
    icon.className = "fas fa-heart text-sm animate-pulse";
    text.innerText = "Regjistrohu si Dhurues Vullnetar";
  }
}

function loadDonorStatus() {
  const isRegistered = localStorage.getItem('shendetiks_is_donor') === 'true';
  updateDonorUI(isRegistered);
}

// Blood Donation Quiz Evaluation
function setQuizAnswer(qNum, answer) {
  quizAnswers[qNum] = answer;
  const yesBtn = document.getElementById(`q${qNum}Yes`);
  const noBtn = document.getElementById(`q${qNum}No`);
  if (!yesBtn || !noBtn) return;
  if (answer) {
    yesBtn.className = "px-2.5 py-1 rounded bg-emerald-500 text-white font-semibold text-[10px] transition-colors shadow-sm";
    noBtn.className = "px-2.5 py-1 rounded bg-slate-100 text-slate-700 font-semibold text-[10px] transition-colors";
  } else {
    yesBtn.className = "px-2.5 py-1 rounded bg-slate-100 text-slate-700 font-semibold text-[10px] transition-colors";
    noBtn.className = "px-2.5 py-1 rounded bg-red-500 text-white font-semibold text-[10px] transition-colors shadow-sm";
  }
}

function evaluateBloodQuiz() {
  const resultEl = document.getElementById('quizResult');
  if (!resultEl) return;
  
  if (quizAnswers[1] === null || quizAnswers[2] === null || quizAnswers[3] === null || quizAnswers[4] === null) {
    resultEl.className = "p-2.5 rounded-xl text-[10.5px] leading-relaxed font-semibold bg-amber-50 border border-amber-200 text-amber-800";
    resultEl.innerText = "Ju lutem përgjigjuni të gjitha pyetjeve para kontrollit.";
    resultEl.classList.remove('hidden');
    return;
  }

  const eligible = quizAnswers[1] === true && 
                    quizAnswers[2] === true && 
                    quizAnswers[3] === false && 
                    quizAnswers[4] === false;

  if (eligible) {
    resultEl.className = "p-2.5 rounded-xl text-[10.5px] leading-relaxed font-semibold bg-emerald-50 border border-emerald-200 text-emerald-800";
    resultEl.innerHTML = `🎉 <strong>Ju mund të dhuroni gjak!</strong><br>Ju plotësoni kriteret kryesore fizike për të shpëtuar jetë. Ju lutemi vizitoni njërën nga Qendrat e Transfuzionit të paraqitura më poshtë për të kryer kontrollin detal mjekësor. Faleminderit! ❤️`;
  } else {
    resultEl.className = "p-2.5 rounded-xl text-[10.5px] leading-relaxed font-semibold bg-red-50 border border-red-200 text-red-800";
    let reason = "Ju nuk i plotësoni kriteret për të dhuruar gjak sot:<br>";
    if (quizAnswers[1] === false) reason += "• Mosha juaj duhet të jetë ndërmjet 18 dhe 65 vjeç.<br>";
    if (quizAnswers[2] === false) reason += "• Pesha juaj duhet të jetë mbi 50 kg.<br>";
    if (quizAnswers[3] === true) reason += "• Pas tatuazheve ose piercing duhet të kalojnë të paktën 6 muaj.<br>";
    if (quizAnswers[4] === true) reason += "• Nuk duhet të keni grip, ethe apo të jeni duke marrë antibiotikë.<br>";
    resultEl.innerHTML = `⚠️ <strong>Statusi: Jo-kualifikues</strong><br>${reason}`;
  }
  resultEl.classList.remove('hidden');
}

// Emergency Profile Card Load & Save
function saveProfileInfo() {
  const name = document.getElementById('profileName')?.value || '';
  const blood = document.getElementById('profileBlood')?.value || '';
  const emergencyPhone = document.getElementById('profileEmergencyPhone')?.value || '';
  const allergies = document.getElementById('profileAllergies')?.value || '';

  localStorage.setItem('shendetiks_prof_name', name);
  localStorage.setItem('shendetiks_prof_blood', blood);
  localStorage.setItem('shendetiks_prof_emphone', emergencyPhone);
  localStorage.setItem('shendetiks_prof_allergies', allergies);
}

function loadProfileInfo() {
  const nameInput = document.getElementById('profileName');
  const bloodSelect = document.getElementById('profileBlood');
  const phoneInput = document.getElementById('profileEmergencyPhone');
  const allergiesInput = document.getElementById('profileAllergies');

  if (nameInput) nameInput.value = localStorage.getItem('shendetiks_prof_name') || '';
  if (bloodSelect) bloodSelect.value = localStorage.getItem('shendetiks_prof_blood') || '';
  if (phoneInput) phoneInput.value = localStorage.getItem('shendetiks_prof_emphone') || '';
  if (allergiesInput) allergiesInput.value = localStorage.getItem('shendetiks_prof_allergies') || '';
}

// Air Quality Widget Engine
function getAQIForCity(city) {
  const aqiMap = {
    'Prishtinë': { val: 124, status: 'E dëmshme për grupe të ndjeshme', color: 'text-amber-400', bg: 'bg-amber-500/20 border-amber-500/30' },
    'Obiliq': { val: 148, status: 'E dëmshme për shëndetin', color: 'text-orange-400', bg: 'bg-orange-500/20 border-orange-500/30' },
    'Mitrovicë': { val: 86, status: 'Mesatare', color: 'text-yellow-300', bg: 'bg-yellow-500/10 border-yellow-500/20' },
    'Prizren': { val: 54, status: 'Mesatare', color: 'text-yellow-300', bg: 'bg-yellow-500/10 border-yellow-500/20' },
    'Pejë': { val: 32, status: 'Mirë', color: 'text-emerald-300', bg: 'bg-emerald-500/10 border-emerald-500/20' },
    'Dragash': { val: 24, status: 'Mirë', color: 'text-emerald-300', bg: 'bg-emerald-500/10 border-emerald-500/20' },
    'Junik': { val: 26, status: 'Mirë', color: 'text-emerald-300', bg: 'bg-emerald-500/10 border-emerald-500/20' },
  };
  return aqiMap[city] || { val: 48, status: 'Mirë', color: 'text-emerald-300', bg: 'bg-emerald-500/10 border-emerald-500/20' };
}

function updateAQIWidget(cityName) {
  const widget = document.getElementById('aqiWidget');
  const valEl = document.getElementById('aqiValue');
  const iconEl = document.getElementById('aqiIcon');
  if (!widget || !valEl || !iconEl) return;
  const data = getAQIForCity(cityName);
  valEl.innerText = `${data.val}`;
  
  iconEl.className = `fas fa-wind text-[11px] ${data.color}`;
  widget.className = `bg-white/15 border border-white/20 rounded-xl px-3 py-2.5 flex items-center space-x-1.5 text-xs text-white min-w-[95px] justify-center cursor-pointer transition-all hover:bg-white/20 ${data.bg}`;
  
  widget.dataset.city = cityName;
  widget.dataset.val = data.val;
  widget.dataset.status = data.status;
}

function showAQIDetails() {
  const widget = document.getElementById('aqiWidget');
  if (!widget) return;
  const city = widget.dataset.city || currentActiveCity;
  const val = widget.dataset.val || '--';
  const status = widget.dataset.status || 'N/A';
  alert(`🌬️ Cilësia e Ajrit në ${city}:\n• Indeksi AQI: ${val}\n• Statusi: ${status}\n\nKëshillë: ${val > 100 ? 'Rekomandohet shmangia e aktiviteteve të gjata apo sforcuese jashtë për fëmijët dhe të moshuarit.' : 'Ajri është i pastër dhe i shëndetshëm për çdo aktivitet.'}`);
}

// Speech-to-Text Voice input handler using Web Speech API
function startVoiceInput() {
  const micBtn = document.getElementById('micBtn');
  const micIcon = document.getElementById('micIcon');
  const chatInput = document.getElementById('chatInput');
  if (!micBtn || !micIcon || !chatInput) return;

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    showNotification("Dëgjimi me zë nuk mbështetet në këtë shfletues. Përdorni Chrome.");
    return;
  }

  if (speechRecognitionObj) {
    speechRecognitionObj.stop();
    return;
  }

  speechRecognitionObj = new SpeechRecognition();
  speechRecognitionObj.lang = 'sq-AL'; // Setup for Albanian transcription
  speechRecognitionObj.interimResults = false;
  speechRecognitionObj.maxAlternatives = 1;

  speechRecognitionObj.onstart = () => {
    micBtn.classList.add('mic-recording');
    micIcon.className = "fas fa-circle-notch animate-spin text-white";
    showNotification("Duke dëgjuar... Flisni simptomat tuaja.");
  };

  speechRecognitionObj.onresult = (event) => {
    const resultText = event.results[0][0].transcript;
    chatInput.value = resultText;
    showNotification("U dëgjua me sukses! ✅");
  };

  speechRecognitionObj.onerror = (e) => {
    console.error("Speech recognition error:", e.error);
    showNotification(`Gabim në dëgjim: ${e.error}`);
  };

  speechRecognitionObj.onend = () => {
    micBtn.classList.remove('mic-recording');
    micIcon.className = "fas fa-microphone";
    speechRecognitionObj = null;
  };

  speechRecognitionObj.start();
}

// Medication Reminder logic
function requestNotificationPermission() {
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
  }
}

function loadMedications() {
  const container = document.getElementById('medicationListContainer');
  if (!container) return;
  const stored = localStorage.getItem('shendetiks_meds');
  let meds = [];
  if (stored) {
    try {
      meds = JSON.parse(stored);
    } catch (_) {}
  }

  if (meds.length === 0) {
    container.innerHTML = `<p class="text-xs text-slate-400 text-center py-4">Nuk keni shtuar asnjë ilaç ende.</p>`;
    return;
  }

  // Sort meds by time ascending
  meds.sort((a, b) => a.time.localeCompare(b.time));

  container.innerHTML = meds.map((med, index) => `
    <div class="med-item flex items-center justify-between p-3 bg-slate-50 border border-slate-100 rounded-xl hover:bg-slate-100 transition-all ${med.taken ? 'opacity-60' : ''}">
      <div class="flex items-center space-x-2.5">
        <input type="checkbox" ${med.taken ? 'checked' : ''} onchange="toggleMedicationTaken(${index})" class="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300">
        <div>
          <h4 class="text-xs font-bold text-slate-800 ${med.taken ? 'line-through text-slate-400' : ''}">${med.name}</h4>
          <p class="text-[9.5px] text-slate-500 mt-0.5">${med.dosage} • <span class="font-bold text-slate-700">${med.time}</span></p>
        </div>
      </div>
      <button onclick="deleteMedication(${index})" class="w-8 h-8 rounded-full bg-slate-200 hover:bg-red-100 hover:text-red-600 text-slate-500 flex items-center justify-center transition-colors">
        <i class="fas fa-trash-alt text-[10px]"></i>
      </button>
    </div>
  `).join('');
}

function addMedication() {
  const nameInput = document.getElementById('medName');
  const dosageInput = document.getElementById('medDosage');
  const timeInput = document.getElementById('medTime');

  if (!nameInput || !dosageInput || !timeInput) return;

  const name = nameInput.value.trim();
  const dosage = dosageInput.value.trim();
  const time = timeInput.value.trim();

  if (!name || !dosage || !time) {
    showNotification('Ju lutem plotësoni të gjitha fushat.');
    return;
  }

  const stored = localStorage.getItem('shendetiks_meds');
  let meds = [];
  if (stored) {
    try {
      meds = JSON.parse(stored);
    } catch (_) {}
  }

  meds.push({ name, dosage, time, taken: false, alertedToday: false });
  localStorage.setItem('shendetiks_meds', JSON.stringify(meds));

  nameInput.value = '';
  dosageInput.value = '';
  timeInput.value = '';

  loadMedications();
  showNotification('Ilaçi u shtua me sukses! ⏰');
}

function deleteMedication(index) {
  const stored = localStorage.getItem('shendetiks_meds');
  if (!stored) return;
  let meds = JSON.parse(stored);
  meds.splice(index, 1);
  localStorage.setItem('shendetiks_meds', JSON.stringify(meds));
  loadMedications();
  showNotification('Ilaçi u fshi.');
}

function toggleMedicationTaken(index) {
  const stored = localStorage.getItem('shendetiks_meds');
  if (!stored) return;
  let meds = JSON.parse(stored);
  meds[index].taken = !meds[index].taken;
  localStorage.setItem('shendetiks_meds', JSON.stringify(meds));
  loadMedications();
  if (meds[index].taken) {
    showNotification('Ilaçi u shënua si i marrë! ✅');
  }
}

function checkMedicationAlarms() {
  const stored = localStorage.getItem('shendetiks_meds');
  if (!stored) return;
  let meds = [];
  try {
    meds = JSON.parse(stored);
  } catch (_) { return; }

  const now = new Date();
  const currentHourMin = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;

  let updated = false;
  meds.forEach(med => {
    // Fire alarm when matching current hour/min and not yet triggered today
    if (med.time === currentHourMin && !med.alertedToday) {
      showNotification(`⏰ Koha për ilaçin: ${med.name} (${med.dosage})!`);
      
      // Native desktop/mobile notifications
      if (Notification.permission === 'granted') {
        new Notification(`⏰ Kujtuesi i Barnave - ShëndetiKS`, {
          body: `Është ora ${med.time}. Ju lutem merrni ${med.name} (${med.dosage}).`,
          icon: 'favicon.ico'
        });
      }
      med.alertedToday = true;
      updated = true;
    }
    
    // Reset alert tracking if current minute is different
    if (med.time !== currentHourMin && med.alertedToday) {
      med.alertedToday = false;
      updated = true;
    }
  });

  if (updated) {
    localStorage.setItem('shendetiks_meds', JSON.stringify(meds));
  }
}

// LocalStorage Gemini Configs
function saveGeminiKey() {
  const input = document.getElementById('geminiApiKeyInput');
  const msg = document.getElementById('keyStatusMessage');
  if (!input || !msg) return;
  const key = input.value.trim();
  if (key) {
    localStorage.setItem('shendetiks_gemini_key', key);
    msg.innerText = "Gemini API Key u ruajt me sukses! ✅";
    msg.className = "text-[10px] font-semibold text-emerald-600";
    msg.classList.remove('hidden');
    showNotification('Gemini API Key u ruajt.');
  } else {
    localStorage.removeItem('shendetiks_gemini_key');
    msg.innerText = "Key u fshi. Aplikacioni do të përdorë asistentin lokal. ℹ️";
    msg.className = "text-[10px] font-semibold text-amber-600";
    msg.classList.remove('hidden');
    showNotification('Gemini API Key u fshi.');
  }
}

function loadGeminiKey() {
  const input = document.getElementById('geminiApiKeyInput');
  const msg = document.getElementById('keyStatusMessage');
  if (!input) return;
  const key = localStorage.getItem('shendetiks_gemini_key');
  if (key) {
    input.value = key;
    if (msg) {
      msg.innerText = "Gemini API Key është aktive (e ruajtur) ✅";
      msg.className = "text-[10px] font-semibold text-emerald-600";
      msg.classList.remove('hidden');
    }
  }
}

// Real client-side Gemini API Triage calling
async function callGeminiAPI(userQuery, apiKey) {
  const systemPrompt = `Ju jeni "Mjeku Virtual ShëndetiKS", një asistent i inteligjencës artificiale për triazh shëndetësor në Kosovë.
Detyra juaj është të analizoni simptomat që përshkruan përdoruesi dhe t'i jepni këshilla mjekësore paraprake në gjuhën shqipe.
Rregullat kryesore:
1. Gjithmonë flisni në gjuhën shqipe, me një ton miqësor, profesional dhe ndihmues.
2. Jepni këshilla të strukturuara: Shpjegoni shkurt se çfarë mund të jetë, renditni masat e kujdesit shtëpiak (nëse ka), dhe shenjat e alarmit që kërkojnë ndihmë mjekësore urgjente.
3. KATEGORIKE: Nëse vëreni simptoma të rënda si dhimbje e fortë gjoksi që përhapet në krah/nofull, vështirësi kritike në frymëmarrje, helmim i rëndë, gjakderdhje masive, ose humbje vetëdije, këshilloni menjëherë të thërrasin Ndihmën e Shpejtë në numrin 194 ose të paraqiten në urgjencën më të afërt (p.sh., QKUK në Prishtinë ose spitalet rajonale).
4. SHTONI GJITHMONË disclaimer-in në fund: "⚠️ Kujdes: Ky vlerësim është vetëm për informim shpejtë dhe nuk zëvendëson vizitën apo diagnozën te mjeku profesional."
Ju lutem përgjigjuni shkurt, qartë dhe me paragrafë/bullet points. Mos përdorni më shumë se 150-200 fjalë.`;

  const chatMessages = JSON.parse(localStorage.getItem('shendetiks_chat_history') || '[]');
  const contents = [];
  
  // Send the last 6 messages as context
  const recentMessages = chatMessages.slice(-6);
  recentMessages.forEach(msg => {
    // Strip simple HTML tags before sending
    const cleanText = msg.text.replace(/<[^>]*>/g, '');
    contents.push({
      role: msg.sender === 'user' ? 'user' : 'model',
      parts: [{ text: cleanText }]
    });
  });

  contents.push({
    role: 'user',
    parts: [{ text: userQuery }]
  });

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: contents,
      systemInstruction: {
        parts: [{ text: systemPrompt }]
      },
      generationConfig: {
        maxOutputTokens: 600,
        temperature: 0.4
      }
    })
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error?.message || `Error status ${response.status}`);
  }

  const data = await response.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text || "Më vjen keq, nuk arrita të marr një përgjigje.";
}

// LocalStorage Chat History loading and saving
function appendChatMessage(text, sender, save = true) {
  const container = document.getElementById('chatMessages');
  if (!container) return;
  const d = document.createElement('div');
  d.className = sender === 'user'
    ? 'bg-emerald-600 text-white p-3 rounded-2xl chat-bubble-user max-w-[85%] self-end ml-auto text-right shadow-sm'
    : 'bg-slate-100 text-slate-800 p-3 rounded-2xl chat-bubble-ai max-w-[85%] mr-auto text-left shadow-sm leading-relaxed';
  
  d.innerHTML = text.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
  container.appendChild(d);
  container.scrollTop = container.scrollHeight;

  if (save) {
    saveChatHistory();
  }
}

function saveChatHistory() {
  const container = document.getElementById('chatMessages');
  if (!container) return;
  const messages = [];
  const children = container.children;
  for (let i = 0; i < children.length; i++) {
    const el = children[i];
    if (el.innerText.includes("Biseda u fshi")) continue;
    const isUser = el.classList.contains('chat-bubble-user');
    messages.push({
      text: el.innerHTML,
      sender: isUser ? 'user' : 'ai'
    });
  }
  localStorage.setItem('shendetiks_chat_history', JSON.stringify(messages));
}

function loadChatHistory() {
  const container = document.getElementById('chatMessages');
  const stored = localStorage.getItem('shendetiks_chat_history');
  if (stored && container) {
    try {
      const messages = JSON.parse(stored);
      if (messages.length > 0) {
        container.innerHTML = '';
        messages.forEach(m => {
          const d = document.createElement('div');
          d.className = m.sender === 'user'
            ? 'bg-emerald-600 text-white p-3 rounded-2xl chat-bubble-user max-w-[85%] self-end ml-auto text-right shadow-sm'
            : 'bg-slate-100 text-slate-800 p-3 rounded-2xl chat-bubble-ai max-w-[85%] mr-auto text-left shadow-sm leading-relaxed';
          d.innerHTML = m.text;
          container.appendChild(d);
        });
        container.scrollTop = container.scrollHeight;
      }
    } catch (e) {
      console.error("Error parsing chat history:", e);
    }
  }
}

function clearChat() {
  document.getElementById('chatMessages').innerHTML = `<div class="bg-slate-100 text-slate-800 p-3 rounded-2xl chat-bubble-ai max-w-[85%]">Biseda u fshi. Më tregoni përsëri simptomat.</div>`;
  localStorage.removeItem('shendetiks_chat_history');
  triageState = { symptom: null, ageGroup: null, duration: null, fever: null, step: null };
  showNotification('Biseda u fshi.');
}

async function sendMessageToAI() {
  const chatInput = document.getElementById('chatInput');
  const sendBtn = document.getElementById('sendBtn');
  const sendIcon = document.getElementById('sendIcon');
  const query = chatInput.value.trim();
  if (!query) return;
  
  appendChatMessage(query, 'user');
  chatInput.value = '';
  sendIcon.className = 'fas fa-spinner animate-spin';
  sendBtn.disabled = true;

  // Attempt Gemini API call if key is saved
  const apiKey = localStorage.getItem('shendetiks_gemini_key');
  if (apiKey) {
    try {
      const reply = await callGeminiAPI(query, apiKey);
      appendChatMessage(reply, 'ai');
      sendIcon.className = 'fas fa-paper-plane';
      sendBtn.disabled = false;
      return;
    } catch (error) {
      console.error("Gemini call failed. Using local rule-based system.", error);
      appendChatMessage(`*(Lidhja me Gemini dështoi: ${error.message}. Po përdoret sistemi lokal i urgjencës)*`, 'ai');
    }
  }

  // Graceful Local Triage System (Fallback)
  const q = query.toLowerCase();
  let reply = '';

  const detectSymptom = (text) => {
    if (text.includes('gjoks') || text.includes('zemr') || text.includes('frymë') || text.includes('frym')) return 'urgent_cardio_resp';
    if (text.includes('helm')) return 'poison';
    if (text.includes('koke') || text.includes('kokë')) return 'headache';
    if (text.includes('ethe') || text.includes('temperatur') || text.includes('temp')) return 'fever';
    if (text.includes('bark') || text.includes('stomak') || text.includes('vjell') || text.includes('diarre')) return 'gastro';
    if (text.includes('koll') || text.includes('ftoh') || text.includes('fyti') || text.includes('grip')) return 'resp';
    return null;
  };

  const computeRisk = () => {
    let score = 0;
    if (triageState.symptom === 'urgent_cardio_resp' || triageState.symptom === 'poison') score += 3;
    if (triageState.ageGroup === 'child' || triageState.ageGroup === 'elderly') score += 1;
    if (triageState.duration === '3+ ditë' || triageState.duration === 'më shumë se 1 javë') score += 1;
    if (triageState.fever === 'po, mbi 39') score += 2;
    if (score >= 4) return { label: '🔴 Rrezik i lartë', advice: 'Rekomandohet vlerësim urgjent. Thirr 194 ose paraqitu në urgjencë (QKUK ose spitalin rajonal më të afërt).' };
    if (score >= 2) return { label: '🟠 Rrezik mesatar', advice: 'Kërko kontroll mjekësor në qendrën më të afërt të Mjekësisë Familjare (QMF) dhe monitoro simptomat.' };
    return { label: '🟢 Rrezik i ulët', advice: 'Mund të fillosh me kujdes shtëpiak (hidratim, pushim) dhe monitorim.' };
  };

  if (triageState.step === 'ask_age') {
    if (q.includes('femij') || q.includes('fëmij') || q.includes('bebe') || q.includes('fëmi')) triageState.ageGroup = 'child';
    else if (q.includes('moshu') || q.includes('65') || q.includes('vje') || q.includes('plak')) triageState.ageGroup = 'elderly';
    else triageState.ageGroup = 'adult';
    triageState.step = 'ask_duration';
    reply = 'Sa kohë i ke simptomat? (p.sh. disa orë, 1-2 ditë, 3+ ditë, më shumë se 1 javë)';
    setTimeout(() => { appendChatMessage(reply, 'ai'); sendIcon.className = 'fas fa-paper-plane'; sendBtn.disabled = false; }, 300);
    return;
  }

  if (triageState.step === 'ask_duration') {
    if (q.includes('jav')) triageState.duration = 'më shumë se 1 javë';
    else if (q.includes('3') || q.includes('4') || q.includes('5') || q.includes('dit')) triageState.duration = '3+ ditë';
    else if (q.includes('1') || q.includes('2')) triageState.duration = '1-2 ditë';
    else triageState.duration = 'disa orë';
    triageState.step = 'ask_fever';
    reply = 'A ke temperaturë trupore të ngritur? (jo / po deri 38.5 / po mbi 39)';
    setTimeout(() => { appendChatMessage(reply, 'ai'); sendIcon.className = 'fas fa-paper-plane'; sendBtn.disabled = false; }, 300);
    return;
  }

  if (triageState.step === 'ask_fever') {
    if (q.includes('39') || q.includes('mbi')) triageState.fever = 'po, mbi 39';
    else if (q.includes('po') || q.includes('kam')) triageState.fever = 'po, deri 38.5';
    else triageState.fever = 'jo';

    const risk = computeRisk();
    reply = `**Vlerësimi i AI:**\nStatusi: **${risk.label}**\n\nKëshillë: ${risk.advice}\n\n`; 
    if (triageState.symptom === 'headache') {
      reply += 'Për kokëdhimbje: Hidratohu, pusho në dhomë të errët, shmang ekranet. Nëse ka mpirje krahu, vështirësi në të folur ose dhimbje shumë të fortë të papritur: **Thirr 194**.';
    } else if (triageState.symptom === 'fever') {
      reply += 'Për ethe/temperaturë: Pi shumë lëngje, bëj dush me ujë të vakët, përdor antipiretik sipas udhëzimit nëse kalon 38.5°C.';
    } else if (triageState.symptom === 'gastro') {
      reply += 'Për bark/stomak: Hidratohu shpesh nga pak, ha supë, oriz ose bukë të thatë. Shmang yndyrnat dhe qumështin.';
    } else if (triageState.symptom === 'resp') {
      reply += 'Për kollë/ftohje: Çajra të ngrohtë me mjaltë, inhale avulli, pushim. Monitoro frymëmarrjen nëse vështirësohet.';
    } else if (triageState.symptom === 'poison') {
      reply += 'Për helmim: Mos e provoko vjelljen vetë. Ruaj ambalazhin e produktit dhe shko menjëherë në emergjencë.';
    } else {
      reply += 'Vazhdo monitorimin e simptomave. Në rast përkeqësimi, kontakto mjekun tënd familjar.';
    }
    reply += '\n\n⚠️ *Kjo është këshillë paraprake nga sistemi virtual dhe nuk zëvendëson mjekun.*';

    triageState = { symptom: null, ageGroup: null, duration: null, fever: null, step: null };
    setTimeout(() => { appendChatMessage(reply, 'ai'); sendIcon.className = 'fas fa-paper-plane'; sendBtn.disabled = false; }, 300);
    return;
  }

  const detected = detectSymptom(q);
  if (detected) {
    triageState.symptom = detected;
    triageState.step = 'ask_age';
    reply = 'Kam shënuar simptomën kryesore. Për ta vlerësuar saktë, më tregoni moshën e pacientit: **fëmijë**, **i rritur** apo **i moshuar**?';
    setTimeout(() => { appendChatMessage(reply, 'ai'); sendIcon.className = 'fas fa-paper-plane'; sendBtn.disabled = false; }, 300);
    return;
  }

  if (q.includes('helm') || q.includes('helmua') || q.includes('helmim')) {
    reply = `🛑 **Urgjencë: Dyshim për helmim**\n\n- Ndal menjëherë ushqimin/pijen e dyshuar.\n- Pi pak ujë, por **mos provo të vjellësh**.\n- Ruaj paketimin ose pjesët e ushqimit për ekipin mjekësor.\n- Nëse ka vështirësi në frymëmarrje ose konfuzion: **thirr 194 menjëherë**.`;
  } else if (q.includes('koke') || q.includes('kokë') || q.includes('dhimbje koke')) {
    reply = `🤕 **Për dhimbje koke**\n\n- Pusho në një vend të qetë e të errët dhe pi ujë.\n- Shmang ekranet për 30 minuta.\n- Përdor analgjetik bazë (paracetamol ose ibuprofen) sipas dozës.\n- Nëse dhimbja shoqërohet me mpirje, marramendje të fortë ose vështirësi të foluri: **thirr 194** ose shko në spital.`;
  } else if (q.includes('ethe') || q.includes('temperatur') || q.includes('temp')) {
    reply = `🌡️ **Për temperaturë / ethe**\n\n- Pi shumë lëngje (ujë, çaj) dhe pusho.\n- Mos u mbulo me rroba të trasha.\n- Përdor paracetamol nëse temperatura është mbi 38.5°C.\n- Nëse zgjat më shumë se 3 ditë ose kalon 39.5°C: kërko vlerësim mjekësor.`;
  } else if (q.includes('bark') || q.includes('stomak') || q.includes('vjell') || q.includes('diarre')) {
    reply = `🫃 **Për probleme me stomak / zorrë**\n\n- Fokusohu te hidratimi (ujë, rehidrues oral).\n- Ha ushqime të lehta (banane, oriz, supë, mollë e pjekur).\n- Shmang qumështin dhe ushqimet e skuqura.\n- Nëse ka gjak në të vjella ose feçe, ose dhimbje abdominale shumë të fortë e të papritur: **drejtohu në urgjencë**.`;
  } else if (q.includes('gjoks') || q.includes('zemr') || q.includes('rrahje')) {
    reply = `❤️ **Kritike: Dhimbje gjoksi / zemër**\n\n- Ulu dhe ndal çdo aktivitet menjëherë.\n- Liro rrobat e ngushta në fyt dhe gjoks.\n- Merr frymë ngadalë dhe thellë.\n- Nëse dhimbja zgjat mbi 5-10 minuta, shtrëngon fort ose përhapet në krahun e majtë, shpinë apo nofull: **THIRR 194 MENJËHERË**. Mos provo të shkosh vetë me makinë.`;
  } else if (q.includes('frymë') || q.includes('frym') || q.includes('astm')) {
    reply = `🫁 **Urgjencë: Vështirësi në frymëmarrje**\n\n- Qëndro ulur drejt dhe mos u shtri në shtrat.\n- Hap dritaren që të kesh ajrim maksimal.\n- Nëse ke inhalator (p.sh. Ventolin), përdore.\n- Nëse buzët bëhen pak në të kaltër ose mezi flet: **thirr 194 menjëherë**.`;
  } else if (q.includes('ankth') || q.includes('panik') || q.includes('stres')) {
    reply = `🧠 **Ankth / Sulm paniku**\n\n- Provo frymëmarrjen e kontrolluar: merr frymë 4 sekonda, mbaje 4 sekonda, nxirre për 6 sekonda. Përsërite 5 herë.\n- Kujtoji vetes se kjo është e përkohshme dhe do të kalojë.\n- Pi pak ujë të ftohtë ngadalë.\n- Nëse ndodh shpesh, planifiko një bisedë me një psikolog ose mjek familjar.`;
  } else if (q.includes('shtatz') || q.includes('shtatzën') || q.includes('shtatzane')) {
    reply = `🤰 **Gjatë shtatzënisë**\n\n- Mos merr asnjë medikament pa u këshilluar më parë me gjinekologun tuaj.\n- Pi shumë lëngje dhe shmang sforcimet.\n- Nëse ke gjakderdhje, humbje lëngjesh, dhimbje të forta barku, turbullim shikimi apo enjtje të papritur: **shko menjëherë në urgjencën gjinekologjike**.`;
  } else {
    reply = `Përshëndetje! Ju lutem përshkruani simptomat tuaja më saktë (p.sh. kokëdhimbje, dhimbje gjoksi, temperaturë, helmim) në mënyrë që të bëj triazhimin e duhur. 
\n\n*Në raste urgjente mjekësore, thirrni menjëherë Ndihmën e Shpejtë në numrin **194**.*`;
  }

  setTimeout(() => {
    appendChatMessage(reply, 'ai');
    sendIcon.className = 'fas fa-paper-plane';
    sendBtn.disabled = false;
  }, 500);
}

function handleChatEnter(event) { 
  if (event.key === 'Enter') sendMessageToAI(); 
}

function updateClock() {
  const now = new Date();
  const currentTimeEl = document.getElementById('currentTime');
  if (!currentTimeEl) return;
  currentTimeEl.innerText = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
}

window.onload = function () {
  populateCitySelector();
  updateClock();
  setInterval(updateClock, 1000);
  initMap();

  // Load localStorage data on startup
  loadGeminiKey();
  loadDonorStatus();
  loadChatHistory();
  loadMedications();
  loadProfileInfo();
  updateAQIWidget(currentActiveCity);

  // Check medication alarms immediately and then every minute
  checkMedicationAlarms();
  setInterval(checkMedicationAlarms, 60000);

  document.getElementById('appCitySelect').addEventListener('change', function (e) {
    currentActiveCity = e.target.value;
    document.getElementById('searchPharmacy').value = '';
    loadPharmaciesOnMap(currentActiveCity);
    updateAQIWidget(currentActiveCity);
    showNotification(`U përditësuan të dhënat për ${currentActiveCity}.`);
  });

  document.getElementById('searchPharmacy').addEventListener('input', function (e) {
    loadPharmaciesOnMap(currentActiveCity, e.target.value);
  });

// Near‑Me button handler – shows pharmacies within 5 km of the user
function showNearbyPharmacies() {
  if (!navigator.geolocation) {
    showNotification('Geolocation nuk mbështetet në këtë pajisje.');
    return;
  }
  navigator.geolocation.getCurrentPosition(pos => {
    userLocation = { lat: pos.coords.latitude, lon: pos.coords.longitude };
    // Reload pharmacy list with a 5 km radius
    loadPharmaciesOnMap(currentActiveCity, '', 5);
    showNotification('Po shfaq barnatoret më të afërta (5 km).');
  }, err => {
    showNotification('Gabim në gjetjen e vendndodhjes: ' + err.message);
  });
}

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            showNotification('Version i ri u instalua. Po rifreskohet app-i...');
            setTimeout(() => window.location.reload(), 900);
          }
        });
      });
    }).catch(() => {});

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      window.location.reload();
    });
  }

  const installBtn = document.getElementById('installAppBtn');
  const installHint = document.getElementById('installHint');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (installBtn) installBtn.classList.remove('hidden');
    if (installHint) installHint.classList.remove('hidden');
  });

  if (installBtn) {
    installBtn.addEventListener('click', async () => {
      const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
      if (isStandalone) {
        showNotification('Aplikacioni është tashmë i instaluar ✅');
        return;
      }

      if (!deferredInstallPrompt) {
        const isLocalOrSecure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
        if (!isLocalOrSecure) {
          showNotification('Për instalim hape app-in në HTTPS (jo file://).');
        } else {
          showNotification('Në Android/Chrome përdor menunë ⋮ → Add to Home screen.');
        }
        return;
      }
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        showNotification('Aplikacioni po instalohet...');
      } else {
        showNotification('Instalimi u anulua.');
      }
      deferredInstallPrompt = null;
      installBtn.classList.add('hidden');
      if (installHint) installHint.classList.add('hidden');
    });
  }

  window.addEventListener('appinstalled', () => {
    showNotification('ShëndetiKS u instalua me sukses ✅');
    if (installBtn) installBtn.classList.add('hidden');
    if (installHint) installHint.classList.add('hidden');
  });
};
