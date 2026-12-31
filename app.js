/* boot loader: GitHub's web uploader refuses to overwrite a file, so the real bundle
   ships under a build-stamped name and this file only points the page at it. */
(function () {
  var s = document.createElement("script");
  s.src = "./app-12312225 (5).js";
  s.async = false;
  document.head.appendChild(s);
})();
