(() => {
  "use strict";
  if (window.SVPThumbnail) return;
  async function read(file) {
    if (!(file instanceof Blob) || !file.size) throw new Error("invalid_image");
    const url = URL.createObjectURL(file);
    const image = new Image();
    try {
      image.src = url;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight) throw new Error("invalid_image");
      const scale = Math.min(1, 1920 / image.naturalWidth, 1080 / image.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("invalid_image");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const result = canvas.toDataURL("image/jpeg", 0.9);
      canvas.width = canvas.height = 1;
      if (!result.startsWith("data:image/jpeg;base64,") || result.length > 11200000) throw new Error("invalid_image");
      return result;
    } finally {
      image.src = "";
      URL.revokeObjectURL(url);
    }
  }
  window.SVPThumbnail = Object.freeze({ read });
})();
