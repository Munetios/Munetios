(() => {
  'use strict';
  const rows = {
    'en-US': ['File ready on this device', 'Processing continues in a background tab. Keep this tab open. When storage is available, an unfinished video resumes when you return. 8K processing is not supported yet.'],
    'es-419': ['Archivo listo en este dispositivo', 'El procesamiento continúa en una pestaña en segundo plano. Mantén esta pestaña abierta. Si hay almacenamiento disponible, un video sin terminar continúa cuando vuelves. El procesamiento en 8K aún no es compatible.'],
    'es-ES': ['Archivo listo en este dispositivo', 'El procesamiento continúa en una pestaña en segundo plano. Mantén esta pestaña abierta. Si hay almacenamiento disponible, un vídeo sin terminar continúa cuando vuelves. El procesamiento en 8K aún no es compatible.'],
    'fr-FR': ['Fichier prêt sur cet appareil', 'Le traitement continue dans un onglet en arrière-plan. Gardez cet onglet ouvert. Si le stockage est disponible, une vidéo inachevée reprend à votre retour. Le traitement en 8K n’est pas encore pris en charge.'],
    de: ['Datei auf diesem Gerät bereit', 'Die Verarbeitung läuft in einem Hintergrundtab weiter. Lass diesen Tab geöffnet. Bei verfügbarem Speicher wird ein unfertiges Video bei deiner Rückkehr fortgesetzt. 8K-Verarbeitung wird noch nicht unterstützt.'],
    it: ['File pronto su questo dispositivo', 'L’elaborazione continua in una scheda in background. Tieni aperta questa scheda. Se lo spazio è disponibile, un video incompleto riprende al tuo ritorno. L’elaborazione in 8K non è ancora supportata.'],
    'pt-BR': ['Arquivo pronto neste dispositivo', 'O processamento continua em uma aba em segundo plano. Mantenha esta aba aberta. Quando há armazenamento disponível, um vídeo inacabado continua quando você volta. O processamento em 8K ainda não é compatível.'],
    'pt-PT': ['Ficheiro pronto neste dispositivo', 'O processamento continua num separador em segundo plano. Mantenha este separador aberto. Se houver armazenamento disponível, um vídeo inacabado continua quando regressar. O processamento em 8K ainda não é suportado.'],
    'zh-CN': ['文件已在此设备上就绪', '处理会在后台标签页中继续。请保持此标签页打开。如果有可用存储空间，未完成的视频将在您返回时继续处理。暂不支持 8K 处理。'],
    'zh-TW': ['檔案已在此裝置上就緒', '處理會在背景分頁中繼續。請保持此分頁開啟。如果有可用儲存空間，未完成的影片將在您返回時繼續處理。暫不支援 8K 處理。'],
    ko: ['이 기기에 파일 준비 완료', '백그라운드 탭에서 처리가 계속됩니다. 이 탭을 열어 두세요. 저장 공간을 사용할 수 있으면 돌아왔을 때 미완료 동영상 처리가 재개됩니다. 8K 처리는 아직 지원되지 않습니다.'],
    ar: ['الملف جاهز على هذا الجهاز', 'تستمر المعالجة في علامة تبويب في الخلفية. أبقِ علامة التبويب مفتوحة. عند توفر مساحة تخزين، تُستأنف معالجة الفيديو غير المكتمل عند عودتك. معالجة 8K غير مدعومة بعد.'],
    hi: ['इस डिवाइस पर फ़ाइल तैयार है', 'बैकग्राउंड टैब में प्रोसेसिंग जारी रहती है। इस टैब को खुला रखें। स्टोरेज उपलब्ध होने पर आपके लौटने पर अधूरे वीडियो की प्रोसेसिंग फिर शुरू होगी। 8K प्रोसेसिंग अभी समर्थित नहीं है।'],
    co: ['Schedariu prontu nant’à stu dispusitivu', 'U trattamentu cuntinueghja in una tabulazione in fondu. Lasciate sta tabulazione aperta. S’ellu ci hè spaziu, u video inachevatu ripiglia à u vostru ritornu. U trattamentu 8K ùn hè ancu suppurtatu.'],
  };
  rows['en-GB'] = rows['en-US']; rows['es-US'] = rows['es-419']; rows['fr-CA'] = rows['fr-FR'];
  window.MunetiosExpressive.addStrings(Object.fromEntries(Object.entries(rows).map(([locale, values]) => [locale, { svpBrowserFileReady: values[0], svpBrowserBackgroundHelp: values[1] }])));
})();
