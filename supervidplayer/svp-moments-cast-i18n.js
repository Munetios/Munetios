/*!
 * SuperVidPlayer Moments (saved points in a video) and Cast strings, in the 17 Munetios locales.
 * Full locales list every string in KEYS order; regional locales only list what differs from their parent
 * (en-GB→en-US, es-ES/es-US→es-419, fr-CA→fr-FR, pt-PT→pt-BR).
 */
(function () {
  "use strict";
  const KEYS = [
    "svpMoments", "svpMomentSave", "svpMomentsEmpty", "svpMomentsLocal", "svpMomentsAccount", "svpMomentJump", "svpMomentName",
    "svpMomentNamePlaceholder", "svpMomentDelete", "svpMomentSaved", "svpMomentRenamed", "svpMomentDeleted", "svpMomentFailed",
    "playerCast", "playerCastStop", "playerCastConnected", "playerCastNoDevices", "playerCastUnavailable",
  ];
  const full = {
    "en-US": ["Moments", "Save this moment", "No moments yet. Save one to come back to this point later.", "Saved in this browser. Sign in to keep them with your account.", "Saved to your account.", "Play from {time}", "Name for the moment at {time}", "Add a name", "Delete the moment at {time}", "Moment saved at {time}", "Name saved", "Moment deleted", "Couldn't save the moment.", "Cast", "Stop casting", "Casting to your device", "No devices found to cast to. Make sure your device is on the same network.", "Casting isn't available for this video right now."],
    "es-419": ["Momentos", "Guardar este momento", "Todavía no hay momentos. Guarda uno para volver a este punto más tarde.", "Guardados en este navegador. Accede para tenerlos en tu cuenta.", "Guardados en tu cuenta.", "Reproducir desde {time}", "Nombre del momento en {time}", "Agregar un nombre", "Borrar el momento en {time}", "Momento guardado en {time}", "Nombre guardado", "Momento borrado", "No se pudo guardar el momento.", "Transmitir", "Dejar de transmitir", "Transmitiendo a tu dispositivo", "No se encontraron dispositivos para transmitir. Asegúrate de que tu dispositivo esté en la misma red.", "No se puede transmitir este video en este momento."],
    "fr-FR": ["Moments", "Enregistrer ce moment", "Aucun moment pour l’instant. Enregistrez-en un pour revenir à ce passage plus tard.", "Enregistrés dans ce navigateur. Connectez-vous pour les garder dans votre compte.", "Enregistrés dans votre compte.", "Lire à partir de {time}", "Nom du moment à {time}", "Ajouter un nom", "Supprimer le moment à {time}", "Moment enregistré à {time}", "Nom enregistré", "Moment supprimé", "Impossible d’enregistrer le moment.", "Caster", "Arrêter la diffusion", "Diffusion sur votre appareil", "Aucun appareil trouvé pour la diffusion. Vérifiez que votre appareil est sur le même réseau.", "Impossible de diffuser cette vidéo pour le moment."],
    "de": ["Momente", "Diesen Moment speichern", "Noch keine Momente. Speichere einen, um später zu dieser Stelle zurückzukehren.", "In diesem Browser gespeichert. Melde dich an, um sie in deinem Konto zu behalten.", "In deinem Konto gespeichert.", "Ab {time} abspielen", "Name für den Moment bei {time}", "Namen hinzufügen", "Moment bei {time} löschen", "Moment bei {time} gespeichert", "Name gespeichert", "Moment gelöscht", "Der Moment konnte nicht gespeichert werden.", "Streamen", "Streamen beenden", "Wird auf deinem Gerät gestreamt", "Keine Geräte zum Streamen gefunden. Achte darauf, dass dein Gerät im selben Netzwerk ist.", "Dieses Video kann gerade nicht gestreamt werden."],
    "it": ["Momenti", "Salva questo momento", "Ancora nessun momento. Salvane uno per tornare a questo punto più tardi.", "Salvati in questo browser. Accedi per conservarli nel tuo account.", "Salvati nel tuo account.", "Riproduci da {time}", "Nome del momento a {time}", "Aggiungi un nome", "Elimina il momento a {time}", "Momento salvato a {time}", "Nome salvato", "Momento eliminato", "Impossibile salvare il momento.", "Trasmetti", "Interrompi trasmissione", "Trasmissione sul tuo dispositivo", "Nessun dispositivo trovato per la trasmissione. Assicurati che il dispositivo sia sulla stessa rete.", "Al momento non è possibile trasmettere questo video."],
    "pt-BR": ["Momentos", "Salvar este momento", "Nenhum momento ainda. Salve um para voltar a este ponto depois.", "Salvos neste navegador. Faça login para mantê-los na sua conta.", "Salvos na sua conta.", "Reproduzir a partir de {time}", "Nome do momento em {time}", "Adicionar um nome", "Excluir o momento em {time}", "Momento salvo em {time}", "Nome salvo", "Momento excluído", "Não foi possível salvar o momento.", "Transmitir", "Parar de transmitir", "Transmitindo para o seu dispositivo", "Nenhum dispositivo encontrado para transmitir. Verifique se o dispositivo está na mesma rede.", "Não é possível transmitir este vídeo agora."],
    "zh-CN": ["时刻", "保存此时刻", "还没有时刻。保存一个，以后可以回到这里。", "已保存在此浏览器中。登录后可保存到你的账号。", "已保存到你的账号。", "从 {time} 开始播放", "{time} 处时刻的名称", "添加名称", "删除 {time} 处的时刻", "已保存 {time} 处的时刻", "名称已保存", "时刻已删除", "无法保存该时刻。", "投放", "停止投放", "正在投放到你的设备", "未找到可投放的设备。请确认设备在同一网络中。", "目前无法投放此视频。"],
    "zh-TW": ["時刻", "儲存這個時刻", "還沒有時刻。儲存一個，之後就能回到這裡。", "已儲存在這個瀏覽器中。登入後即可保存在你的帳戶。", "已儲存到你的帳戶。", "從 {time} 開始播放", "{time} 時刻的名稱", "新增名稱", "刪除 {time} 的時刻", "已儲存 {time} 的時刻", "名稱已儲存", "時刻已刪除", "無法儲存這個時刻。", "投放", "停止投放", "正在投放到你的裝置", "找不到可投放的裝置。請確認裝置在同一個網路中。", "目前無法投放這部影片。"],
    "ko": ["순간", "이 순간 저장", "아직 저장한 순간이 없습니다. 나중에 이 지점으로 돌아오려면 저장하세요.", "이 브라우저에 저장되었습니다. 계정에 보관하려면 로그인하세요.", "계정에 저장되었습니다.", "{time}부터 재생", "{time} 순간의 이름", "이름 추가", "{time} 순간 삭제", "{time} 순간을 저장했습니다", "이름을 저장했습니다", "순간을 삭제했습니다", "순간을 저장할 수 없습니다.", "전송", "전송 중지", "기기로 전송 중", "전송할 기기를 찾을 수 없습니다. 기기가 같은 네트워크에 있는지 확인하세요.", "지금은 이 동영상을 전송할 수 없습니다."],
    "ar": ["اللحظات", "حفظ هذه اللحظة", "لا توجد لحظات بعد. احفظ لحظة للعودة إلى هذه النقطة لاحقًا.", "محفوظة في هذا المتصفح. سجّل الدخول للاحتفاظ بها في حسابك.", "محفوظة في حسابك.", "التشغيل من {time}", "اسم اللحظة عند {time}", "إضافة اسم", "حذف اللحظة عند {time}", "تم حفظ اللحظة عند {time}", "تم حفظ الاسم", "تم حذف اللحظة", "تعذّر حفظ اللحظة.", "بث", "إيقاف البث", "جارٍ البث إلى جهازك", "لم يتم العثور على أجهزة للبث. تأكد من أن جهازك على الشبكة نفسها.", "لا يمكن بث هذا الفيديو الآن."],
    "hi": ["पल", "यह पल सेव करें", "अभी कोई पल नहीं है. बाद में इस जगह पर लौटने के लिए एक पल सेव करें.", "इस ब्राउज़र में सेव किए गए. इन्हें अपने खाते में रखने के लिए साइन इन करें.", "आपके खाते में सेव किए गए.", "{time} से चलाएं", "{time} वाले पल का नाम", "नाम जोड़ें", "{time} वाला पल मिटाएं", "{time} पर पल सेव किया गया", "नाम सेव किया गया", "पल मिटाया गया", "पल सेव नहीं किया जा सका.", "कास्ट करें", "कास्ट करना बंद करें", "आपके डिवाइस पर कास्ट हो रहा है", "कास्ट करने के लिए कोई डिवाइस नहीं मिला. पक्का करें कि आपका डिवाइस उसी नेटवर्क पर है.", "अभी यह वीडियो कास्ट नहीं किया जा सकता."],
    "co": ["Mumenti", "Salvà stu mumentu", "Ancu nisun mumentu. Salvatene unu per vultà à stu puntu più tardi.", "Salvati in stu navigatore. Cunnettetevi per tenali in u vostru contu.", "Salvati in u vostru contu.", "Leghje da {time}", "Nome di u mumentu à {time}", "Aghjunghje un nome", "Squassà u mumentu à {time}", "Mumentu salvatu à {time}", "Nome salvatu", "Mumentu squassatu", "Ùn si pò micca salvà u mumentu.", "Trasmette", "Piantà a trasmissione", "Trasmissione nant’à u vostru apparechju", "Nisun apparechju trovu per trasmette. Verificate chì u vostru apparechju hè nant’à a stessa reta.", "Stu video ùn si pò micca trasmette avà."],
  };
  const regional = {
    "en-GB": { svpMomentFailed: "Could not save the moment." },
    "es-ES": { playerCastUnavailable: "No se puede transmitir este vídeo en este momento.", svpMomentsLocal: "Guardados en este navegador. Inicia sesión para tenerlos en tu cuenta.", svpMomentName: "Nombre del momento en {time}", svpMomentNamePlaceholder: "Añadir un nombre", svpMomentDelete: "Eliminar el momento en {time}", svpMomentDeleted: "Momento eliminado" },
    "es-US": {},
    "fr-CA": { playerCast: "Diffuser" },
    "pt-PT": {
      svpMomentSave: "Guardar este momento", svpMomentsEmpty: "Ainda não há momentos. Guarde um para voltar a este ponto mais tarde.",
      svpMomentsLocal: "Guardados neste navegador. Inicie sessão para os manter na sua conta.", svpMomentsAccount: "Guardados na sua conta.",
      svpMomentDelete: "Eliminar o momento em {time}", svpMomentSaved: "Momento guardado em {time}", svpMomentRenamed: "Nome guardado",
      svpMomentDeleted: "Momento eliminado", svpMomentFailed: "Não foi possível guardar o momento.", playerCastConnected: "A transmitir para o seu dispositivo",
    },
  };
  // Shown when the device picker couldn't open because the video's MP4 took a moment to load: one more tap opens it
  const ready = {
    "en-US": "Ready to cast. Select Cast again to choose a device.",
    "en-GB": "Ready to cast. Select Cast again to choose a device.",
    "es-419": "Listo para transmitir. Selecciona Transmitir de nuevo para elegir un dispositivo.",
    "es-ES": "Listo para transmitir. Selecciona Transmitir de nuevo para elegir un dispositivo.",
    "es-US": "Listo para transmitir. Selecciona Transmitir de nuevo para elegir un dispositivo.",
    "fr-FR": "Prêt à caster. Sélectionnez Caster à nouveau pour choisir un appareil.",
    "fr-CA": "Prêt à diffuser. Sélectionnez Diffuser à nouveau pour choisir un appareil.",
    "de": "Bereit zum Streamen. Wähle noch einmal Streamen, um ein Gerät auszusuchen.",
    "it": "Pronto per la trasmissione. Seleziona di nuovo Trasmetti per scegliere un dispositivo.",
    "pt-BR": "Pronto para transmitir. Selecione Transmitir de novo para escolher um dispositivo.",
    "pt-PT": "Pronto para transmitir. Selecione Transmitir novamente para escolher um dispositivo.",
    "zh-CN": "已准备好投放。再次选择“投放”即可选择设备。",
    "zh-TW": "已準備好投放。再次選取「投放」即可選擇裝置。",
    "ko": "전송할 준비가 되었습니다. 기기를 선택하려면 전송을 다시 선택하세요.",
    "ar": "جاهز للبث. اختر بث مرة أخرى لاختيار جهاز.",
    "hi": "कास्ट करने के लिए तैयार. डिवाइस चुनने के लिए कास्ट करें को फिर से चुनें.",
    "co": "Prontu à trasmette. Sceglite torna Trasmette per sceglie un apparechju.",
  };
  const strings = {};
  for (const [locale, list] of Object.entries(full)) {
    if (list.length !== KEYS.length) console.warn("svp-moments-cast-i18n: " + locale + " has " + list.length + " strings, expected " + KEYS.length);
    strings[locale] = {};
    KEYS.forEach((key, index) => { if (list[index] !== undefined) strings[locale][key] = list[index]; });
  }
  for (const [locale, values] of Object.entries(regional)) strings[locale] = { ...(strings[locale] || {}), ...values };
  for (const [locale, value] of Object.entries(ready)) strings[locale] = { ...(strings[locale] || {}), playerCastReady: value };
  if (window.MunetiosExpressive && window.MunetiosExpressive.addStrings) window.MunetiosExpressive.addStrings(strings);
})();
