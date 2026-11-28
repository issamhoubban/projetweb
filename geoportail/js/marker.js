// Marqueur à l'endroit où l'on clique sur la carte (un seul marqueur à la fois, déplacé à chaque clic).
// À charger après js/app.js : il utilise la carte « map » définie dans app.js.
(function () {
  let marker = null;

  function remove() {
    if (marker) { map.removeLayer(marker); marker = null; }
  }

  function popupContent(latlng) {
    const box = document.createElement("div");
    const coords = document.createElement("div");
    coords.textContent = latlng.lat.toFixed(5) + ", " + latlng.lng.toFixed(5);
    coords.style.fontWeight = "600";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "Retirer le marqueur";
    btn.style.cssText = "margin-top:6px;padding:3px 8px;border:1px solid #cfd9d7;border-radius:4px;background:#fff;cursor:pointer;font:inherit;font-size:.8rem";
    btn.onclick = remove;
    box.append(coords, btn);
    return box;
  }

  map.on("click", e => {
    if (!marker) marker = L.marker(e.latlng, {title: "Point sélectionné", keyboard: false}).addTo(map);
    else marker.setLatLng(e.latlng);
    marker.bindPopup(popupContent(e.latlng), {autoPan: false, closeButton: true}).openPopup();
  });
})();
