// Public branding only. Christmas season matches Discover: day after Thanksgiving through Dec 31.
(() => {
  const now = new Date();
  const year = now.getFullYear();
  const novemberFirst = new Date(year, 10, 1);
  const thanksgiving = 1 + ((4 - novemberFirst.getDay() + 7) % 7) + 21;
  const christmas = now.getMonth() === 11 || (now.getMonth() === 10 && now.getDate() > thanksgiving);
  const logo = christmas ? "/Christmas%20Logo.jpg?v=e903406" : "/Official%20Logo.png?v=e903406";
  window.brcBrandLogo = logo;
  document.documentElement.style.setProperty("--brc-brand-image", 'url("' + logo + '")');
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("img[data-brc-brand]").forEach(img => { img.src = logo; });
  });
})();
