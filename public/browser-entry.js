const embeddedPreview = new URLSearchParams(location.search).has('phone-preview') && window.parent !== window;
const desktop = matchMedia('(min-width: 601px), (hover: hover) and (pointer: fine)');
if (!window.KitchenAndroid && desktop.matches && !embeddedPreview) {
  location.replace('/preview.html' + location.search + location.hash);
} else {
  const script = document.createElement('script');
  script.src = '/app.js';
  document.head.appendChild(script);
}
