import type { ReportingCopyKey } from "./en";

export const ES_REPORTING_COPY: Record<ReportingCopyKey, string> = {
  "link.browserHint":
    "Ábrelo en Safari o Chrome. Si se abre dentro del chat, usa el menú de la página para abrirlo en tu navegador o copia el enlace.",
  "link.copyButton": "Copiar enlace",
  "link.copyAddress": "Copiar dirección",
  "chat.welcomeLinked":
    "¡Hola! Este chat está conectado a {account}.{gardens}\nCuéntame en tus palabras qué trabajo hiciste y envía fotos si tienes. Para usar otra cuenta, envía SWITCH.{menu}",
  "chat.hello": "¡Hola! Tu reporte sigue abierto, así que seguimos donde íbamos.",
  "link.notLinked":
    "Este chat no está conectado a ninguna cuenta. Envía CONNECT para vincular una.{menu}",
  "link.disconnected":
    "Listo. Este chat ya no está conectado a {account}, y cualquier permiso de reportes por chat que aprobaste para ella queda en pausa. Envía CONNECT para vincular una cuenta.{menu}",
  "link.disconnectBusy":
    "Hay un reporte o una revisión en camino con esta cuenta, así que todavía no puedo desconectarla. Termínalo o cancélalo y envía DISCONNECT otra vez.",
  "link.disconnectHint":
    "Para desconectar este chat de tu cuenta, envía DISCONNECT. Para usar otra cuenta, envía SWITCH.",
  "report.explainGarden":
    "Estos son los jardines en los que está tu cuenta. Elige aquel donde hiciste este trabajo, o únete a otro jardín.",
  "report.explainGardenUnlinked":
    "Un jardín es la comunidad o el lugar al que pertenece tu trabajo. Elige aquel donde hiciste este trabajo, o envía CONNECT para vincular tu cuenta y elegir entre tus propios jardines.",
  "report.explainAction":
    "Estos son los tipos de trabajo que {garden} registra ahora. Elige el que más se parezca a lo que hiciste; los detalles vienen después.",
  "report.explainField": "{title}: {hint}. Elige la opción que mejor encaje.",
  "report.explainNumber": "{title} es un número{unit}: {hint}. Por ejemplo, 12.",
  "report.explainNumberPlain": "{title} es un número{unit}. Por ejemplo, 12.",
  "report.fieldLead": "¿{title}?",
  "report.fieldLeadHint": "{title}: {hint}.",
  "consent.notice":
    "¡Hola! Soy el asistente de reportes de Green Goods. Para ayudarte a reportar el trabajo del jardín, guardo y leo los mensajes y archivos que envías aquí{processors}. Nada se hace público hasta que confirmes un reporte. Lo que envíes antes de responder queda guardado sin leer: lo borro de inmediato si dices que no, y a las {hours} horas si no respondes.\n\nAl aceptar, aceptas las reglas para compartir, versión {version}: https://www.greengoods.app/terms. Comparte solo material propio o que tengas permiso para publicar, con permiso de cada adulto identificable. No envíes menores identificables, información personal sensible, abuso, odio, amenazas, contenido sexual o ilegal, fraude ni spam. Los reportes confirmados se publican en Arbitrum e IPFS; las copias independientes pueden permanecer para siempre.\n\nEnvía STOP en cualquier momento para detenerme, DELETE para borrar tus datos no publicados o HELP para soporte ({support}).\n\n¿Estás de acuerdo?",
  "consent.processors": " y puedo usar IA para entenderlos",
  "consent.agree": "Acepto",
  "consent.decline": "No, gracias",
  "consent.declined":
    "De acuerdo. No procesaré tus mensajes y eliminé lo que enviaste. Escribe a {support} si cambias de opinión.",
  "consent.grantedPlain": "¡Gracias!",
  "consent.granted": "¡Gracias! Cuéntame el trabajo que hiciste. Puedes enviar texto y fotos.",
  "consent.stopped":
    "Detuviste el asistente. No leeré mensajes nuevos hasta que envíes START. Los reportes publicados siguen siendo públicos; los borradores sin publicar se están eliminando. Soporte: {support}",
  "consent.deleted":
    "Se están eliminando tus borradores y archivos sin publicar. Los reportes publicados siguen públicos en la cadena e IPFS y no se pueden borrar. Soporte: {support}",
  "consent.deletedPublished":
    "Tu copia privada se está eliminando. Un reporte ya se había publicado y sigue siendo público: {link}.",
  help: "Reportes de Green Goods:\n• Describe tu trabajo y envía fotos para iniciar un reporte.\n• NEW inicia un reporte nuevo, STATUS muestra dónde vas, CANCEL cancela el reporte actual.\n• GARDEN cambia el jardín de tu reporte, y JOIN muestra cómo unirte a otro jardín.\n• Responsables: envíen REVIEW para ver trabajos pendientes de revisión.\n• CONNECT, o la dirección de tu cuenta sola, vincula tu cuenta de Green Goods: abre el enlace de verificación que te envío y envía aquí solo el código de seis dígitos. RECOVER vuelve a conectar una cuenta si pierdes acceso al chat.\n• ACCOUNT muestra qué cuenta usa este chat, DISCONNECT la desvincula y SWITCH vincula otra.\n• LANGUAGE te deja elegir inglés, español o portugués.\n• STOP detiene el procesamiento y START lo reanuda. DELETE borra los datos no publicados.{menu}\nSoporte: {support}",
  "menu.commands": "\n• Toca Menú, junto a donde escribes, para ver los comandos principales.",
  "menu.account": " Para ver más tarde la cuenta de este chat, toca /account en el Menú.",
  "language.ask": "¿En qué idioma quieres que te escriba?{how}",
  "language.askWords": " Envía LANG EN (English), LANG ES (Español) o LANG PT (Português).",
  "language.en": "English",
  "language.es": "Español",
  "language.pt": "Português",
  "intake.paused":
    "Los reportes están en pausa por mantenimiento. Tu mensaje está guardado y responderé cuando se reanuden. Soporte: {support}",
  "intake.limited":
    "No pude procesar todo lo que enviaste. Espera unos minutos y vuelve a enviar lo que faltó o pulsa el botón de nuevo.",
  "media.storageFull":
    "No hay espacio para este archivo. Prueba con uno más pequeño. Si cancelas un reporte sin terminar que ya no necesitas, liberarás el espacio que ocupan sus archivos privados.",
  "media.photoAdded": "Foto agregada a tu reporte.",
  "media.photosAdded": "{count} fotos agregadas a tu reporte.",
  "media.stillAdding":
    "Todavía estoy agregando tus archivos. Te mostraré el resumen en cuanto estén listos.",
  "media.fileRead": "Leí tu archivo y agregué a tu reporte lo que pude.",
  "media.fileKept": "Guardé tu archivo en privado. Te preguntaré los detalles.",
  "media.photoRepeated": "Esa foto ya está en tu reporte.",
  "media.tooLarge":
    "Ese archivo pesa más de 10 MB, así que no puedo usarlo. Tu reporte está guardado; envía un archivo más pequeño.",
  "media.unsupported":
    "No puedo usar ese tipo de archivo. Tu reporte está guardado; envía fotos (JPEG, PNG o WebP), un PDF, un archivo de Word o Excel, un CSV, o escribe los detalles.",
  "media.unreadable":
    "No pude leer ese archivo. Puede estar dañado, protegido con contraseña o tener macros. Tu reporte está guardado; envíalo de nuevo como PDF o fotos, o escribe los detalles.",
  "media.pdfTooLong":
    "Ese documento tiene más de 20 páginas, así que no lo leí. Envía las páginas importantes como un PDF más corto o como fotos.",
  "media.voiceOff": "Todavía no se aceptan notas de voz. Por favor, escribe tu actualización.",
  "media.voicePaused": "Ahora no puedo escuchar notas de voz. Por favor, escribe tu actualización.",
  "media.voiceTooLong":
    "Esa nota de voz dura más de 2 minutos, así que no la envié a ningún lado. Envía una más corta o escribe tu actualización.",
  "media.voiceEmpty":
    "No pude oír palabras en esa nota de voz. Inténtalo de nuevo o escribe tu actualización.",
  "media.voiceFailed":
    "No pude transcribir esa nota de voz. Tu reporte está guardado; inténtalo de nuevo o escribe tu actualización.",
  "voice.consent":
    "¿Puedo transcribir tus notas de voz? Envío la grabación a un servicio de IA para convertirla en texto, agrego el texto a tu reporte y te lo muestro para que lo revises. La grabación nunca se publica.",
  "voice.agree": "Sí, transcribir",
  "voice.decline": "No, escribiré",
  "voice.granted": "Gracias. Estoy transcribiendo tu nota de voz.",
  "voice.declined":
    "De acuerdo, no transcribiré notas de voz. Por favor, escribe tu actualización.",
  "voice.heard": "Escuché: “{transcript}”\nSi entendí algo mal, envía la corrección.",
  "media.documentsOff":
    "Guardé tu archivo en privado, pero la lectura de documentos está desactivada por ahora. Escribe los datos clave o envía fotos.",
  "media.fetchFailed": "No pude descargar tu archivo. Por favor, envíalo de nuevo.",
  "media.failed":
    "Algo salió mal mientras agregaba tu archivo. Tu reporte está guardado; por favor, envía el archivo de nuevo.",
  "media.late": "Ese archivo llegó después de que confirmaste tu reporte, así que no se agregó.",
  "media.hiddenExcluded":
    "Algunas hojas, filas o columnas de tu hoja de cálculo estaban ocultas, así que las dejé fuera.",
  "media.partial":
    "Solo pude leer parte de ese archivo. Revisa el resumen con cuidado antes de confirmar.",
  "media.wordNative":
    "Leí el texto del documento de Word, pero no pude leer sus imágenes ni gráficos. Revisa el resumen antes de confirmar.",
  "media.spreadsheetNative":
    "Leí las celdas visibles de la hoja de cálculo, pero no pude leer sus imágenes ni gráficos. Revisa el resumen antes de confirmar.",
  "report.askGarden": "¿Para qué jardín es este reporte?",
  "report.askOwnGarden": "¿Para cuál de tus jardines es este reporte?",
  "report.joinAnother": "Unirse a otro jardín",
  "report.changeGarden": "Cambiar de jardín",
  "report.gardenTaken": "{garden} es tu único jardín, así que lo usaré para este reporte.{how}",
  "report.gardenTakenWords": " Envía GARDEN para cambiarlo, o JOIN para unirte a otro jardín.",
  "report.gardenDropped":
    "Esta cuenta no está en {garden}, así que tu reporte necesita otro jardín.",
  "report.gardenUnlisted":
    "El jardín de este reporte ya no recibe reportes por chat, así que necesita otro jardín.",
  "report.joinFirst":
    "Aún no veo {account} en ningún jardín, así que no hay adónde enviar este reporte. Está guardado.\n\nÚnete al Jardín Comunitario aquí abajo, o pide a un responsable de tu jardín que agregue esta cuenta. Un jardín al que acabas de unirte puede tardar unos minutos en aparecer aquí.",
  "report.joinFirstSteward":
    "Aún no veo {account} en ningún jardín, así que no hay adónde enviar este reporte. Está guardado.\n\nPide a un responsable de tu jardín que agregue esta cuenta. Puede tardar unos minutos en aparecer aquí después de que lo haga.",
  "report.joinAnotherHow":
    "Tu cuenta {account} puede reportar en los jardines en los que está.\n\nPara sumar uno, únete al Jardín Comunitario aquí abajo, o pide a un responsable de otro jardín que agregue esta cuenta. Un jardín al que acabas de unirte puede tardar unos minutos en aparecer aquí.",
  "report.joinAnotherSteward":
    "Tu cuenta {account} puede reportar en los jardines en los que está. Para sumar uno, pide a un responsable de ese jardín que agregue esta cuenta. Puede tardar unos minutos en aparecer aquí después de que lo haga.",
  "report.checkAgain": "Revisar de nuevo",
  "report.showMyGardens": "Ver mis jardines",
  "report.gardensUnavailable":
    "No puedo cargar la lista de jardines en este momento. Tu mensaje está guardado; escríbeme de nuevo en unos minutos. Soporte: {support}",
  "report.ownGardensUnavailable":
    "No puedo cargar tus jardines en este momento. Es un problema de mi lado y tu reporte está guardado. Toca Intentar de nuevo o envía cualquier mensaje.",
  "report.questionPosition": "{position} de {total} · ",
  "report.actionAdoptedOne":
    "Entendido: {action} en {garden}. Una pregunta rápida y luego un resumen para revisar.",
  "report.actionAdoptedMany":
    "Entendido: {action} en {garden}. {count} preguntas rápidas y luego un resumen para revisar.",
  "question.milestoneType": "¿Qué instalaste o terminaste?",
  "question.milestoneSolar": "¿Qué potencia solar instalaste, en kW? Por ejemplo, 5 kW.",
  "question.milestoneBattery":
    "¿Cuánta capacidad de batería añadiste, en kWh? Por ejemplo, 10 kWh.",
  "question.milestoneInternet":
    "¿Qué velocidad tiene ahora la conexión, en Mbps? Por ejemplo, 50 Mbps.",
  "question.milestoneRetrofit": "¿Cuántas rehabilitaciones terminaste?",
  "question.milestoneCommissioning": "¿Cuántos sistemas probaste y entregaste?",
  "question.seedlingsPlanted": "¿Cuántas plántulas plantaste?",
  "question.seedlingsAndSpecies": "¿Cuántas plántulas plantaste, y de qué especies?",
  "question.participants": "¿Cuántas personas participaron?",
  "question.speciesTags": "¿Qué especies plantaste?",
  "report.descriptionStale":
    "\nTu descripción todavía dice {was}. Envía EDIT para cambiar el texto.",
  "suggest.last": "¿Igual que la última vez: {action} en {garden}?",
  "suggest.lastGarden": "¿El mismo jardín que la última vez: {garden}?",
  "suggest.lastAction": "¿La misma actividad que la última vez: {action}?",
  "suggest.use": "Sí",
  "suggest.change": "Otra cosa",
  "suggest.never": "No sugerir más",
  "suggest.off": "De acuerdo, no lo sugeriré más.",
  "report.accepted": "Tengo:{facts}",
  "report.factNew": "\n• {title}: {now}",
  "report.factChanged": "\n• {title}: {now} (antes: {was})",
  "report.factTime": "Tiempo dedicado",
  "report.askAction": "¿Qué actividad de {garden} describe mejor tu trabajo?",
  "report.moreChoices": "Más opciones",
  "report.noActions":
    "{garden} no tiene actividades abiertas para reportar ahora. Tu borrador está guardado. Envía EDIT para elegir otro jardín, o escribe a {support} si no lo esperabas.",
  "report.catalogUnavailable":
    "No pude cargar las actividades de {garden} en este momento. Es un problema de mi lado y tu borrador está guardado. Toca Intentar de nuevo o envía cualquier mensaje.",
  "report.tryAgain": "Intentar de nuevo",
  "report.choiceHelp":
    "No estoy seguro de cuál quieres decir. Toca una opción de abajo o responde con su número. Envía HELP para ver todo lo que puedo hacer, o CANCEL para detener este reporte.",
  "report.askNumber": "{title} Envía solo el número{unit}.",
  "report.askChoice": "{title}",
  "report.askMulti": "{title} Puedes elegir más de una, por ejemplo: 1, 3.",
  "report.askText": "{title}",
  "report.askExactCount": "¿Cuál fue la cantidad exacta?",
  "report.askTime": "¿Cuánto tiempo dedicaste a este trabajo? Por ejemplo: 2 horas o 45 minutos.",
  "report.askTimeUnit": "¿Fueron {value} horas o {value} minutos?",
  "report.hours": "Horas",
  "report.minutes": "Minutos",
  "report.askTitle": "¿Qué título debería tener este reporte?",
  "report.askFeedback": "Describe en una o dos frases el trabajo que hiciste.",
  "report.askEvidence": "Envía {count} foto(s) del trabajo.",
  "report.evidenceLimit":
    "Esta actividad acepta hasta {maximum} fotos, así que no agregué la última.",
  "report.evidenceWaiting":
    "Todavía espero {count} foto(s) del trabajo. {how} Guardaré tu reporte durante {days} días después de tu última respuesta.",
  "report.sendPhotos": "Puedes enviar fotos en este chat.",
  "report.sendPhotosTelegram":
    "Puedes enviar fotos en este chat desde tu teléfono o desde Telegram Desktop.",
  "report.photosKept":
    "Esta actividad acepta hasta {maximum} fotos, así que tu reporte conserva las primeras {maximum} que enviaste.",
  "report.photoAdded": "Foto recibida ({have} hasta ahora).",
  "report.conflict":
    "Me dijiste «{current}» para {field}, pero se sugirió «{proposed}» a partir de {source}. ¿Cuál es correcto?",
  "report.keepCurrent": "Mantener {current}",
  "report.useProposed": "Usar {proposed}",
  "report.unsupportedInput":
    "{action} necesita una lista ({field}) que aún no puedo recoger en el chat. Elige otra actividad o envía esta desde la app de Green Goods. Tu borrador está guardado.",
  "report.invalid.not_a_number": "Responde con un número, por ejemplo 12.",
  "report.invalid.ambiguous_number":
    "¿Es un número entero o decimal? Escríbelo sin separador de miles, por ejemplo 1200 o 1,2.",
  "report.invalid.negative": "Responde con un número igual o mayor que cero.",
  "report.invalid.whole_number":
    "Responde con un número entero igual o mayor que uno, por ejemplo 2.",
  "report.invalid.unit_mismatch":
    "Esto se cuenta en {unit}, pero escribiste {stated}. ¿Puedes darlo en {unit}?",
  "report.invalid.unit_required": "Incluye la unidad, por ejemplo 2 horas o 30 minutos.",
  "report.invalid.too_long": "Es un poco largo. ¿Puedes acortarlo?",
  "report.invalid.empty": "No recibí una respuesta. ¿Puedes intentarlo de nuevo?",
  "report.summaryButtonInstruction":
    "Toca Confirmar para publicar, Editar para cambiar algo o Cancelar.",
  "report.summaryCodeInstruction":
    "Responde CONFIRM {token} para publicar, EDIT para cambiar algo o CANCEL.",
  "publish.consentButtonInstruction": "Toca Publicar para continuar.",
  "publish.consentCodeInstruction": "Responde PUBLISH {token} para continuar.",
  "review.summaryButtonInstruction":
    "Toca Confirmar para registrarla, Editar para cambiarla o Cancelar.",
  "review.summaryCodeInstruction":
    "Responde CONFIRM {token} para registrarla, EDIT para cambiarla o CANCEL.",
  "report.summary":
    "Revisa tu reporte para {garden}:\n• Actividad: {action}\n• Título: {title}\n• Tiempo dedicado: {time}\n• Descripción: {feedback}{details}\n• Fotos: {photos}\n\nAl publicarse, el título, la descripción, los detalles y las fotos se hacen públicos en Arbitrum e IPFS y no se pueden borrar.{account}\n\nAl confirmar, aceptas hacer público este reporte exacto y confirmas que tienes permiso para compartir su contenido y cada adulto identificable. No contiene menores identificables ni información personal sensible.\n\n{instruction}",
  "report.summaryAccount": "\nLo publicará tu cuenta {account}.",
  "report.confirm": "Confirmar",
  "report.edit": "Editar",
  "report.cancel": "Cancelar",
  "edit.garden": "Jardín",
  "edit.action": "Actividad",
  "edit.title": "Título",
  "edit.time": "Tiempo dedicado",
  "edit.feedback": "Descripción",
  "report.editPrompt": "¿Qué quieres cambiar? Dímelo, por ejemplo: «fueron 3 horas».",
  "report.cancelled": "Reporte cancelado. El contenido sin publicar se eliminará.",
  "report.cancelHint": "Para cancelar este reporte, responde CANCEL.",
  "report.nothingToCancel": "No hay ningún reporte en curso.",
  "report.confirmToken": "Para publicar, responde CONFIRM {token}.",
  "report.frozen": "Este reporte se está publicando, así que no puedo cambiarlo ahora.",
  "report.alreadyPublished": "Ese reporte ya está publicado. Envía NEW para empezar otro.",
  "report.newStarted": "Nuevo reporte iniciado. Cuéntame el trabajo que hiciste.",
  "report.resumeFirst":
    "Tienes un reporte en curso. Envía CANCEL para descartarlo o continúa con él.",
  "report.status": "Tu reporte para {garden} está {state}.",
  "state.collecting": "todavía en preparación",
  "state.review": "esperando tu confirmación",
  "state.authority": "esperando la verificación de la cuenta",
  "state.preparing": "preparándose para publicar",
  "state.signature": "esperando tu firma",
  "state.choice": "esperando que elijas cómo publicarlo",
  "state.publishing": "publicándose",
  "report.noStatus": "No tienes un reporte en curso. Describe tu trabajo para empezar uno.",
  "report.expired":
    "Tu reporte sin terminar caducó tras 7 días sin actividad, así que se eliminó su contenido privado.",
  "link.request":
    "Para publicar, verifica aquí tu cuenta de Green Goods (billetera o passkey). El enlace caduca en 10 minutos y nunca mueve fondos.",
  "link.label": "Verificar cuenta",
  "link.pairHint": "Cuando la página muestre un código, envía aquí solo los seis dígitos.",
  "link.otherAccountHint":
    "La página se abre con la cuenta que tu navegador usó por última vez. Para vincular otra, toca «Usa otra cuenta» allí.",
  "link.paired": "Tu cuenta {account} ya está vinculada.{gardens}{next}",
  "link.nextReport":
    "\nAhora cuéntame en tus palabras qué trabajo hiciste y envía fotos si tienes.",
  "link.nextReview": " Para ver los trabajos pendientes de revisión, envía REVIEW.",
  "link.nextJoin":
    "\nAún no la veo en ningún jardín. Para reportar, únete al Jardín Comunitario aquí abajo, o pide a un responsable de tu jardín que agregue esta cuenta. Un jardín al que acabas de unirte puede tardar unos minutos en aparecer aquí.",
  "link.nextJoinSteward":
    "\nAún no la veo en ningún jardín. Para reportar, pide a un responsable de tu jardín que agregue esta cuenta. Puede tardar unos minutos en aparecer aquí después de que lo haga.",
  "link.gardens": "\nTus jardines: {gardens}.",
  "link.gardensMore": "{gardens} y {count} más",
  "link.gardensUnknown": "\nNo puedo cargar tus jardines en este momento.",
  "link.joinCommunity": "Abre este enlace para unirte al Jardín Comunitario con {account}.",
  "link.joinCommunityQuestion":
    "Aún no veo tu cuenta en este jardín. Únete al Jardín Comunitario y luego toca Ya me uní.",
  "link.joinCommunityLabel": "Unirse al Jardín Comunitario",
  "link.joined": "Ya me uní",
  "link.noGardens":
    "\nAún no veo esta cuenta en un jardín. Si acabas de unirte, puede tardar unos minutos en aparecer.",
  "link.offer":
    "¡Hola! Te ayudo a reportar el trabajo del jardín en Green Goods. ¿Quieres conectar tu cuenta primero, para mostrarte tus jardines? También puedes contarme lo que hiciste y te pediré conectarla cuando publiques.",
  "link.offerLabel": "Conectar cuenta",
  "link.offerDeclined":
    "No hay problema. Cuéntame el trabajo que hiciste; puedes enviar texto y fotos. Envía CONNECT cuando quieras vincular tu cuenta.{menu}",
  "link.connect":
    "Para conectar tu cuenta de Green Goods (billetera o passkey), verifícala aquí. El enlace caduca en 10 minutos y nunca mueve fondos.",
  "link.connectNamed":
    "{account} está en: {gardens}.\nPara conectarla a este chat, verifícala aquí con esa cuenta. El enlace caduca en 10 minutos y nunca mueve fondos.",
  "link.connectNamedNoGardens":
    "Todavía no veo {account} en ningún jardín.\nPara conectarla a este chat, verifícala aquí con esa cuenta. El enlace caduca en 10 minutos y nunca mueve fondos.",
  "link.already":
    "Este chat está conectado a {account}.{gardens}\nPara usar otra cuenta, envía SWITCH.{menu}",
  "link.pairFailed":
    "Ese código no coincide con ninguna verificación abierta. Revisa el código en la página de Green Goods.",
  "link.accountMismatch":
    "Este chat está vinculado a otra cuenta. Verifica con {account} o escribe a {support}.",
  "link.accountTaken":
    "Esa cuenta ya está vinculada a otro chat. Si es tuya, envía RECOVER desde el chat que quieres usar. Soporte: {support}",
  "publish.consent":
    "¿Publicar tu reporte confirmado en {garden} desde {account}? El título, la descripción, los detalles y las fotos se hacen públicos y no se pueden borrar. Al publicar, aceptas hacer público este reporte exacto y confirmas que tienes permiso para compartir su contenido y cada adulto identificable. No contiene menores identificables ni información personal sensible. {instruction}",
  "publish.publish": "Publicar",
  "publish.signLink": "Abre esta página para revisar y firmar la publicación exacta con tu {kind}.",
  "publish.signLabel": "Revisar y publicar",
  "publish.grantOffer":
    "Tu cuenta con passkey puede permitir que Green Goods publique tus próximos reportes en {garden} después de que confirmes cada uno aquí: hasta {count} reportes en 24 horas, solo reportes, revocable cuando quieras. O publica solo este reporte.",
  "publish.grantLater":
    "La próxima vez, tu cuenta con passkey puede permitir que Green Goods publique tus reportes en {garden} después de que confirmes cada uno aquí: hasta {count} reportes en 24 horas, solo reportes, revocable cuando quieras. Te lo preguntaré con tu próximo reporte.",
  "publish.allowReporting": "Permitir reportes en el chat",
  "publish.thisReportOnly": "Publicar solo este reporte",
  "publish.roleMissing":
    "Tu cuenta no es jardinera de {garden}, así que no puedo publicar allí. Tu reporte está guardado; pide a un responsable del jardín que te agregue y responde RETRY.",
  "publish.paused":
    "La publicación está en pausa. Tu reporte confirmado está guardado y continuará cuando se reanude.",
  "publish.preparationFailed":
    "No pude preparar tu reporte para publicarlo. Está guardado; responde RETRY para intentarlo de nuevo.",
  "publish.sending": "Publicando tu reporte. Te avisaré cuando esté en la cadena.",
  "publish.uncertain":
    "Tu publicación se envió, pero aún no puedo confirmarla en la cadena. No la enviaré dos veces; te avisaré cuando lo sepa.",
  "publish.unknown":
    "No recibí respuesta de tu billetera, así que aún no sé si se envió. No lo enviaré otra vez; estoy revisando la cadena y te diré lo que encuentre.",
  "publish.unconfirmed":
    "Revisé la cadena y todavía no encuentro tu reporte, así que dejé de buscarlo. No lo enviaré otra vez. Si no aparece en el jardín, escribe a {support}.",
  "publish.linkExpired":
    "Tu enlace para publicar caducó antes de que se enviara nada, así que no se publicó nada. Tu reporte está guardado; responde RETRY para recibir un enlace nuevo.",
  "publish.stillConfirming": "{stillConfirming} Te escribiré cuando tu reporte esté publicado.",
  "publish.safeSigners":
    "{safeSigners}. {safeSignersDetail} Te escribiré cuando tu reporte esté publicado.",
  "publish.publishedChecking":
    "Tu reporte está publicado. El equipo de Green Goods está revisando su registro, así que todavía no puedo enviarte el enlace. No necesitas firmar ni enviar nada otra vez.",
  "publish.attestationUnread":
    "La transacción está confirmada, pero todavía no puedo leer los detalles de la atestación, así que dejé de revisar. No necesitas firmar ni enviar nada otra vez. Si tu reporte no aparece en el jardín, escribe a {support}.",
  "publish.rejected":
    "La firma fue rechazada, así que no se publicó nada. Aquí está tu reporte otra vez; confírmalo cuando quieras.",
  "publish.reverted":
    "La publicación falló en la cadena. Tu reporte está guardado; revísalo y confírmalo de nuevo para reintentar.",
  "publish.confirmed":
    "La transacción está confirmada. Estoy revisando los detalles de la atestación y te enviaré el enlace cuando lo tenga. No necesitas firmar ni enviar nada otra vez.",
  "publish.viewAttestation": "Ver atestación",
  "publish.viewTransaction": "Ver transacción",
  "publish.published": "Tu reporte está publicado ✅",
  "grant.active":
    "Los reportes desde el chat están activos para {garden} hasta {until}. Igual te pediré que confirmes cada reporte.",
  "grant.checking":
    "Aún no sé si se envió. Estoy revisando la cadena y no volveré a enviarlo. Te avisaré cuando sepa más.",
  "link.mediaLimit":
    "Aún no puedo vincular estos chats. Entre los dos tienen demasiados archivos en espera o guardados.",
  "grant.unavailable":
    "No puedo publicar esto desde el chat: el permiso de reporte está en pausa, se agotó o terminó. Confirma de nuevo y te enviaré una página para firmarlo tú.",
  "grant.paused": "El permiso de reportes está en pausa. Te pediré publicar con tu passkey.",
  "grant.spent":
    "El permiso de reportes de este jardín se agotó por ahora. Te pediré publicar con tu passkey.",
  "review.pendingList": "Trabajo esperando tu revisión en {garden}. Elige uno para empezar:",
  "review.none": "No hay trabajo esperando tu revisión.",
  "review.resumeFirst":
    "Tienes una revisión en curso. Envía CANCEL para descartarla o continúa con ella.",
  "review.askDecision":
    "¿Apruebas o rechazas «{title}» de {gardener}? Puedes dar tu nivel de confianza y tu comentario en la misma respuesta.",
  "review.approve": "Aprobar",
  "review.reject": "Rechazar",
  "review.askConfidence": "¿Qué tanta confianza tienes en este trabajo?",
  "review.confidence.1": "Baja",
  "review.confidence.2": "Media",
  "review.confidence.3": "Alta",
  "review.askFeedback":
    "Agrega comentarios para quien hizo el trabajo (serán públicos). Si apruebas puedes responder SKIP.",
  "review.summary":
    "Tu revisión de «{title}» en {garden}:\n• Decisión: {decision}\n• Confianza: {confidence}\n• Comentarios: {feedback}\n• Método: revisión humana\n\nLa decisión y los comentarios se hacen públicos en Arbitrum.\n{instruction}",
  "review.selfReview": "No puedes revisar tu propio trabajo.",
  "review.notSteward":
    "Tu cuenta no es responsable de {garden}, así que no puedes revisar este trabajo.",
  "review.notOperator":
    "Tu cuenta no es responsable de ningún jardín, así que no tienes trabajos para revisar.",
  "review.recorded": "Tu revisión quedó registrada ✅",
  "review.viewWork": "Ver el trabajo",
  "account.wallet": "billetera",
  "account.passkey": "llave de acceso",
  "review.link":
    "Para revisar trabajos, verifica aquí tu cuenta existente de Green Goods (billetera o llave de acceso). El enlace vence en 10 minutos y nunca mueve fondos.",
  "review.confidence.0": "Ninguna",
  "review.askRejectionFeedback": "Dile al jardinero por qué rechazas este trabajo (será público).",
  "review.noFeedback": "(ninguno)",
  "review.feedbackInvalid": "Envía un comentario de hasta 2.000 caracteres.",
  "review.frozen": "Esta revisión ya no se puede cambiar porque se está registrando.",
  "review.confirmToken":
    "Para registrar tu revisión, responde CONFIRM {token} tal como aparece en el resumen.",
  "review.cancelled": "Revisión cancelada. No se registró nada.",
  "review.signLink": "Abre esta página para revisar y firmar tu decisión con tu {kind}.",
  "review.signLabel": "Revisar y firmar",
  "review.grantLink":
    "Abre esta página para registrar esta decisión confirmada y permitir hasta 5 revisiones, incluida esta, para este jardín durante 1 hora. Debes confirmar cada revisión por separado en el chat.",
  "review.grantLabel": "Permitir revisiones en el chat",
  "review.rejectedBeforeSend":
    "La firma fue rechazada, así que tu revisión no se registró. Aquí está de nuevo; confírmala cuando quieras.",
  "review.reverted":
    "El registro de tu revisión falló en la cadena. Revísala y confírmala de nuevo para reintentar.",
  "review.unconfirmed":
    "Revisé la cadena y todavía no encuentro tu revisión, así que dejé de buscarla. No la enviaré otra vez. Si no aparece en el trabajo, escribe a {support}.",
  "review.stillConfirming": "{stillConfirming} Te escribiré cuando tu revisión quede registrada.",
  "review.safeSigners":
    "{safeSigners}. {safeSignersDetail} Te escribiré cuando tu revisión quede registrada.",
  "review.recordedChecking":
    "Tu revisión quedó registrada. El equipo de Green Goods está revisando su registro, así que todavía no puedo enviarte el enlace. No necesitas firmar ni enviar nada otra vez.",
  "review.linkExpired":
    "Tu enlace para firmar caducó antes de que se enviara nada, así que tu revisión no se registró. Tu decisión está guardada; responde RETRY para recibir un enlace nuevo.",
  "review.attestationUnread":
    "La transacción está confirmada, pero todavía no puedo leer los detalles de la atestación, así que dejé de revisar. No necesitas firmar ni enviar nada otra vez. Si tu revisión no aparece en el trabajo, escribe a {support}.",
  "recovery.started":
    "Para mover tu cuenta de Green Goods a este chat, abre esta página y verifica la cuenta que usabas antes. El enlace caduca en 10 minutos.",
  "recovery.code": "Escribe este código en la página de recuperación de Green Goods: {code}",
  "recovery.completed":
    "Este chat ya está vinculado a tu cuenta. El chat anterior ya no tiene acceso y cualquier permiso de reportes queda en pausa hasta que lo apruebes de nuevo.",
  "recovery.label": "Mover mi cuenta",
  "recovery.alreadyLinked": "Este chat ya está vinculado a {account}. No hay nada que mover.",
  "recovery.draftOpen":
    "Primero termina o cancela el reporte de este chat y luego envía RECOVER de nuevo.",
  "recovery.suspended":
    "El acceso de este chat está en pausa mientras tu cuenta se mueve a otro chat. Soporte: {support}",
  "error.generic": "Algo salió mal de mi lado. Tu reporte está guardado. Soporte: {support}",
};
