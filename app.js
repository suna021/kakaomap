const STORAGE_KEY = "kakao_js_key";
const SEOUL = { lat: 37.566826, lng: 126.9786567 };
const SEARCH_RADIUS = 2000;
const KAKAO_MAX_RADIUS = 20000;
const FIND_RADII = [10000, 20000, 30000];

const CAFES = [
  { id: "compose", name: "컴포즈", query: "컴포즈커피", match: ["컴포즈"], icon: "icons/compose.svg" },
  { id: "mega", name: "메가", query: "메가MGC커피", match: ["메가"], icon: "icons/mega.svg" },
  { id: "mammoth", name: "메머드", query: "매머드커피", match: ["매머드", "메머드"], icon: "icons/mammoth.png" },
  { id: "tenpercent", name: "텐퍼센트", query: "텐퍼센트커피", match: ["텐퍼센트"], icon: "icons/tenpercent.svg" },
  { id: "oozy", name: "우지커피", query: "우지커피", match: ["우지"], icon: "icons/oozy.svg" }
];

let map;
let places;
let infoWindow;
let meOverlay;
let meLatLng;
let cafeItems = [];
let searchSeq = 0;
let watching = false;
let idleTimer;
let ignoreIdle = false;
let selectedBrand = null;
let openHour = null;
const hoursCache = {};

function showSetup() {
  document.getElementById("setup").classList.add("show");
}

function loadMap(appKey) {
  const script = document.createElement("script");
  script.src =
    "https://dapi.kakao.com/v2/maps/sdk.js?appkey=" +
    encodeURIComponent(appKey) +
    "&autoload=false&libraries=services";
  script.onload = function () {
    kakao.maps.load(initMap);
  };
  script.onerror = showSetup;
  document.head.appendChild(script);
}

function initMap() {
  map = new kakao.maps.Map(document.getElementById("map"), {
    center: new kakao.maps.LatLng(SEOUL.lat, SEOUL.lng),
    level: 5
  });
  places = new kakao.maps.services.Places();
  infoWindow = new kakao.maps.InfoWindow({ zIndex: 4 });

  document.getElementById("my-location").addEventListener("click", goToMe);
  document.getElementById("brand-list").addEventListener("click", onBrandClick);
  document.getElementById("hour-filter").addEventListener("change", onHourChange);
  kakao.maps.event.addListener(map, "idle", onMapIdle);

  goToMe();
}

function onBrandClick(e) {
  const btn = e.target.closest("[data-brand]");
  if (!btn) return;
  selectedBrand = selectedBrand === btn.dataset.brand ? null : btn.dataset.brand;
  document.querySelectorAll("#brand-list [data-brand]").forEach(function (el) {
    el.classList.toggle("active", el.dataset.brand === selectedBrand);
  });
  applyFilters();
}

function onHourChange(e) {
  const value = e.target.value;
  openHour = value ? Number(value) : null;
  if (!openHour) {
    applyFilters();
    return;
  }
  e.target.disabled = true;
  ignoreIdle = true;
  clearTimeout(idleTimer);
  locateMe()
    .then(goToNearestOpen)
    .finally(function () {
      e.target.disabled = false;
    });
}

function locateMe() {
  return new Promise(function (resolve) {
    if (!navigator.geolocation) {
      resolve(meLatLng || map.getCenter());
      return;
    }
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        updateMe(pos.coords.latitude, pos.coords.longitude, false);
        resolve(meLatLng);
      },
      function () {
        resolve(meLatLng || map.getCenter());
      },
      { enableHighAccuracy: true, timeout: 5000 }
    );
  });
}

function goToNearestOpen(origin) {
  function tryAt(i) {
    if (i >= FIND_RADII.length) {
      alert("30km 이내에 오전 " + openHour + "시 오픈 매장이 없습니다.");
      setTimeout(function () { ignoreIdle = false; }, 700);
      return;
    }
    const radius = FIND_RADII[i];
    return searchCafes(origin, radius).then(function (items) {
      if (!items) return tryAt(i + 1);
      const nearest = nearestOpen(origin, items, radius);
      if (!nearest) return tryAt(i + 1);
      const pos = new kakao.maps.LatLng(nearest.place.y, nearest.place.x);
      map.setLevel(4);
      map.setCenter(pos);
      openInfo(nearest, pos);
      setTimeout(function () { ignoreIdle = false; }, 700);
    });
  }
  return tryAt(0);
}

function opensAtSelected(item) {
  return item.openStarts && item.openStarts.indexOf(openHour) !== -1;
}

function nearestOpen(origin, items, maxMeters) {
  let best = null;
  let bestDist = Infinity;
  (items || []).forEach(function (item) {
    if (!opensAtSelected(item)) return;
    if (selectedBrand && item.cafe.id !== selectedBrand) return;
    const dist = metersBetween(
      origin.getLat(),
      origin.getLng(),
      Number(item.place.y),
      Number(item.place.x)
    );
    if (dist > maxMeters) return;
    if (dist < bestDist) {
      best = item;
      bestDist = dist;
    }
  });
  return best;
}

function metersBetween(lat1, lng1, lat2, lng2) {
  const toRad = function (d) { return (d * Math.PI) / 180; };
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function goToMe() {
  if (!navigator.geolocation) {
    alert("이 브라우저는 위치를 지원하지 않습니다.");
    searchCafes(map.getCenter());
    return;
  }

  navigator.geolocation.getCurrentPosition(
    function (pos) {
      updateMe(pos.coords.latitude, pos.coords.longitude, true);
      startWatch();
    },
    function () {
      alert("위치 권한이 필요합니다. 브라우저에서 허용한 뒤 다시 눌러주세요.");
      searchCafes(map.getCenter());
    },
    { enableHighAccuracy: true, timeout: 8000 }
  );
}

function startWatch() {
  if (watching) return;
  watching = true;
  navigator.geolocation.watchPosition(
    function (pos) {
      updateMe(pos.coords.latitude, pos.coords.longitude, false);
    },
    function () {},
    { enableHighAccuracy: true, maximumAge: 4000 }
  );
}

function updateMe(lat, lng, pan) {
  meLatLng = new kakao.maps.LatLng(lat, lng);
  if (!meOverlay) {
    const dot = document.createElement("div");
    dot.className = "me-dot";
    meOverlay = new kakao.maps.CustomOverlay({
      content: dot,
      position: meLatLng,
      zIndex: 6
    });
    meOverlay.setMap(map);
  } else {
    meOverlay.setPosition(meLatLng);
  }

  if (pan) {
    map.setLevel(5);
    map.setCenter(meLatLng);
    searchCafes(meLatLng);
  }
}

function onMapIdle() {
  if (ignoreIdle) return;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(function () {
    searchCafes(map.getCenter());
  }, 400);
}

function searchCafes(center, radius) {
  const seq = ++searchSeq;
  const limit = radius || SEARCH_RADIUS;
  return Promise.all(CAFES.map(function (cafe) {
    return searchBrand(cafe, center, limit);
  })).then(function (groups) {
    if (seq !== searchSeq) return null;
    const next = [];
    groups.forEach(function (group, i) {
      group.forEach(function (place) {
        const dist = metersBetween(
          center.getLat(),
          center.getLng(),
          Number(place.y),
          Number(place.x)
        );
        if (dist > limit) return;
        next.push({ place: place, cafe: CAFES[i] });
      });
    });
    const ready = openHour ? fillHours(next) : Promise.resolve();
    return ready.then(function () {
      if (seq !== searchSeq) return null;
      renderItems(next);
      return cafeItems;
    });
  });
}

function searchBrand(cafe, center, radius) {
  return new Promise(function (resolve) {
    const found = [];
    const options = {
      location: center,
      sort: kakao.maps.services.SortBy.DISTANCE
    };
    if (radius <= KAKAO_MAX_RADIUS) options.radius = radius;

    places.keywordSearch(
      cafe.query,
      function (data, status, pagination) {
        if (status === kakao.maps.services.Status.OK) {
          data.forEach(function (place) {
            if (cafe.match.some(function (word) {
              return place.place_name.includes(word);
            })) {
              found.push(place);
            }
          });
          if (pagination && pagination.hasNextPage) {
            pagination.nextPage();
            return;
          }
        }
        resolve(found);
      },
      options
    );
  });
}

function fillHours(items) {
  return Promise.all(items.map(function (item) {
    const id = item.place.id;
    if (hoursCache[id]) {
      item.openStarts = hoursCache[id].openStarts || [];
      item.hours = hoursCache[id].hours;
      return;
    }
    return fetch("/hours?id=" + encodeURIComponent(id))
      .then(function (res) { return res.json(); })
      .then(function (info) {
        hoursCache[id] = info;
        item.openStarts = info.openStarts || [];
        item.hours = info.hours;
      })
      .catch(function () {
        item.openStarts = [];
        item.hours = "";
      });
  }));
}

function renderItems(items) {
  clearCafeMarkers();
  cafeItems = items.map(function (item) {
    const overlay = addCafeMarker(item);
    return {
      cafe: item.cafe,
      place: item.place,
      overlay: overlay,
      openStarts: item.openStarts,
      hours: item.hours
    };
  });
  applyFilters();
}

function addCafeMarker(item) {
  const place = item.place;
  const cafe = item.cafe;
  const pos = new kakao.maps.LatLng(place.y, place.x);
  const pin = document.createElement("button");
  pin.type = "button";
  pin.className = "cafe-pin";
  pin.title = place.place_name;
  pin.innerHTML = '<img src="' + cafe.icon + '" alt="' + cafe.name + '" />';

  pin.addEventListener("click", function () {
    openInfo(item, pos);
  });

  return new kakao.maps.CustomOverlay({
    map: map,
    position: pos,
    content: pin,
    yAnchor: 1,
    zIndex: 3
  });
}

function openInfo(item, pos) {
  const hours = item.hours ? "<span>" + item.hours + "</span>" : "";
  infoWindow.setContent(
    '<div class="place-info"><strong>' +
      item.place.place_name +
      "</strong><span>" +
      (item.place.road_address_name || item.place.address_name) +
      "</span>" +
      hours +
      "</div>"
  );
  infoWindow.setPosition(pos);
  infoWindow.open(map);
}

function applyFilters() {
  cafeItems.forEach(function (item) {
    const brandOk = !selectedBrand || item.cafe.id === selectedBrand;
    const hourOk = !openHour || opensAtSelected(item);
    item.overlay.setMap(brandOk && hourOk ? map : null);
  });
  if (infoWindow) infoWindow.close();
}

function clearCafeMarkers() {
  cafeItems.forEach(function (item) {
    item.overlay.setMap(null);
  });
  cafeItems = [];
  if (infoWindow) infoWindow.close();
}

function getAppKey() {
  const fromConfig = window.KAKAO_JS_KEY;
  if (fromConfig && fromConfig !== "YOUR_KAKAO_JS_KEY") return fromConfig;
  return localStorage.getItem(STORAGE_KEY);
}

document.getElementById("key-form").addEventListener("submit", function (e) {
  e.preventDefault();
  const key = document.getElementById("app-key").value.trim();
  localStorage.setItem(STORAGE_KEY, key);
  location.reload();
});

const saved = getAppKey();
if (saved) loadMap(saved);
else showSetup();
