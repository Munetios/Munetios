(() => {
  const page = location.pathname.split("/")[2];
  location.replace("/supervidplayer/" + location.search + "#" + page);
})();
