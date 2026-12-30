import type { ReportingCopyKey } from "./en";

export const PT_REPORTING_COPY: Record<ReportingCopyKey, string> = {
  "link.browserHint":
    "Abra no Safari ou Chrome. Se abrir dentro do app de chat, use o menu da página para abrir no navegador ou copie o link.",
  "link.copyButton": "Copiar link",
  "link.copyAddress": "Copiar endereço",
  "chat.welcomeLinked":
    "Olá! Este chat está conectado a {account}.{gardens}\nConte com suas palavras o trabalho que você fez e envie fotos se tiver. Para usar outra conta, envie SWITCH.{menu}",
  "chat.hello": "Olá! Seu relato continua aberto, então seguimos de onde paramos.",
  "link.notLinked":
    "Este chat não está conectado a nenhuma conta. Envie CONNECT para vincular uma.{menu}",
  "link.disconnected":
    "Pronto. Este chat não está mais conectado a {account}, e qualquer permissão de relatos pelo chat que você aprovou para ela fica pausada. Envie CONNECT para vincular uma conta.{menu}",
  "link.disconnectBusy":
    "Há um relato ou uma revisão a caminho com esta conta, então ainda não posso desconectá-la. Termine ou cancele e envie DISCONNECT de novo.",
  "link.disconnectHint":
    "Para desconectar este chat da sua conta, envie DISCONNECT. Para usar outra conta, envie SWITCH.",
  "report.explainGarden":
    "Estes são os jardins em que sua conta está. Escolha aquele onde você fez este trabalho, ou entre em outro jardim.",
  "report.explainGardenUnlinked":
    "Um jardim é a comunidade ou o lugar a que seu trabalho pertence. Escolha aquele onde você fez este trabalho, ou envie CONNECT para vincular sua conta e escolher entre os seus jardins.",
  "report.explainAction":
    "Estes são os tipos de trabalho que {garden} acompanha agora. Escolha o mais parecido com o que você fez; os detalhes vêm depois.",
  "report.explainField": "{title}: {hint}. Escolha a opção que melhor se encaixa.",
  "report.explainNumber": "{title} é um número{unit}: {hint}. Por exemplo, 12.",
  "report.explainNumberPlain": "{title} é um número{unit}. Por exemplo, 12.",
  "report.fieldLead": "{title}?",
  "report.fieldLeadHint": "{title}: {hint}.",
  "consent.notice":
    "Olá! Sou o assistente de relatos do Green Goods. Para ajudar você a relatar o trabalho no jardim, eu guardo e leio as mensagens e os arquivos que você envia aqui{processors}. Nada fica público até você confirmar um relato. O que você enviar antes de responder fica guardado sem ser lido: apago na hora se você disser não, e depois de {hours} horas se não responder.\n\nAo concordar, você aceita as regras de compartilhamento, versão {version}: https://www.greengoods.app/terms. Compartilhe apenas material seu ou que tenha permissão para publicar, com a permissão de cada adulto identificável. Não envie crianças identificáveis, informações pessoais sensíveis, abuso, ódio, ameaças, conteúdo sexual ou ilegal, fraude ou spam. Relatos confirmados ficam públicos na Arbitrum e no IPFS; cópias independentes podem permanecer para sempre.\n\nEnvie STOP a qualquer momento para parar, DELETE para apagar seus dados não publicados ou HELP para suporte ({support}).\n\nVocê concorda?",
  "consent.processors": " e posso usar IA para entendê-los",
  "consent.agree": "Concordo",
  "consent.decline": "Não, obrigado",
  "consent.declined":
    "Tudo bem. Não vou processar suas mensagens e apaguei o que você enviou. Escreva para {support} se mudar de ideia.",
  "consent.grantedPlain": "Obrigado!",
  "consent.granted": "Obrigado! Conte o trabalho que você fez. Você pode enviar texto e fotos.",
  "consent.stopped":
    "Você parou o assistente. Não vou ler mensagens novas até você enviar START. Os relatos publicados continuam públicos; os rascunhos não publicados estão sendo apagados. Suporte: {support}",
  "consent.deleted":
    "Seus rascunhos e arquivos não publicados estão sendo apagados. Os relatos publicados continuam públicos na blockchain e no IPFS e não podem ser removidos. Suporte: {support}",
  "consent.deletedPublished":
    "Sua cópia privada está sendo apagada. Um relato já tinha sido publicado e continua público: {link}.",
  help: "Relatos do Green Goods:\n• Descreva seu trabalho e envie fotos para começar um relato.\n• NEW começa um relato novo, STATUS mostra onde você está, CANCEL cancela o relato atual.\n• GARDEN troca o jardim do seu relato, e JOIN mostra como entrar em outro jardim.\n• Responsáveis: enviem REVIEW para ver trabalhos aguardando revisão.\n• CONNECT, ou o endereço da sua conta sozinho, vincula sua conta Green Goods: abra o link de verificação que envio e envie só o código de seis dígitos neste chat. RECOVER reconecta uma conta após perder o acesso ao chat.\n• ACCOUNT mostra qual conta este chat usa, DISCONNECT a desvincula e SWITCH vincula outra.\n• LANGUAGE permite escolher inglês, espanhol ou português.\n• STOP para o processamento e START o retoma. DELETE apaga os dados não publicados.{menu}\nSuporte: {support}",
  "menu.commands":
    "\n• Toque em Menu, ao lado de onde você digita, para ver os comandos principais.",
  "menu.account": " Para ver depois a conta deste chat, toque em /account no Menu.",
  "language.ask": "Em qual idioma você quer que eu escreva?{how}",
  "language.askWords": " Envie LANG EN (English), LANG ES (Español) ou LANG PT (Português).",
  "language.en": "English",
  "language.es": "Español",
  "language.pt": "Português",
  "intake.paused":
    "Os relatos estão pausados para manutenção. Sua mensagem foi guardada e vou responder quando voltarem. Suporte: {support}",
  "intake.limited":
    "Não consegui processar tudo o que você enviou. Aguarde alguns minutos e envie de novo o que faltou ou toque no botão novamente.",
  "media.storageFull":
    "Não há espaço para este arquivo. Tente um arquivo menor. Cancelar um relato inacabado que você não precisa mais guardar libera o espaço dos arquivos privados.",
  "media.photoAdded": "Foto adicionada ao seu relato.",
  "media.photosAdded": "{count} fotos adicionadas ao seu relato.",
  "media.stillAdding":
    "Ainda estou adicionando seus arquivos. Vou mostrar o resumo assim que estiverem prontos.",
  "media.fileRead": "Li seu arquivo e adicionei ao seu relato o que consegui.",
  "media.fileKept": "Salvei seu arquivo com privacidade. Vou perguntar os detalhes.",
  "media.photoRepeated": "Essa foto já está no seu relato.",
  "media.tooLarge":
    "Esse arquivo tem mais de 10 MB, então não posso usá-lo. Seu relato está salvo; envie um arquivo menor.",
  "media.unsupported":
    "Não posso usar esse tipo de arquivo. Seu relato está salvo; envie fotos (JPEG, PNG ou WebP), um PDF, um arquivo do Word ou Excel, um CSV, ou digite os detalhes.",
  "media.unreadable":
    "Não consegui ler esse arquivo. Ele pode estar danificado, protegido por senha ou conter macros. Seu relato está salvo; envie-o de novo como PDF ou fotos, ou digite os detalhes.",
  "media.pdfTooLong":
    "Esse documento tem mais de 20 páginas, então não o li. Envie as páginas importantes como um PDF menor ou como fotos.",
  "media.voiceOff": "Ainda não aceitamos mensagens de voz. Por favor, digite sua atualização.",
  "media.voicePaused":
    "Agora não consigo ouvir mensagens de voz. Por favor, digite sua atualização.",
  "media.voiceTooLong":
    "Essa mensagem de voz tem mais de 2 minutos, então não a enviei para lugar nenhum. Envie uma mais curta ou digite sua atualização.",
  "media.voiceEmpty":
    "Não consegui ouvir palavras nessa mensagem de voz. Tente de novo ou digite sua atualização.",
  "media.voiceFailed":
    "Não consegui transcrever essa mensagem de voz. Seu relato está salvo; tente de novo ou digite sua atualização.",
  "voice.consent":
    "Posso transcrever suas mensagens de voz? Envio a gravação para um serviço de IA transformá-la em texto, adiciono o texto ao seu relato e mostro para você conferir. A gravação nunca é publicada.",
  "voice.agree": "Sim, transcrever",
  "voice.decline": "Não, vou digitar",
  "voice.granted": "Obrigado. Estou transcrevendo sua mensagem de voz.",
  "voice.declined":
    "Certo, não vou transcrever mensagens de voz. Por favor, digite sua atualização.",
  "voice.heard": "Ouvi: “{transcript}”\nSe entendi algo errado, é só enviar a correção.",
  "media.documentsOff":
    "Salvei seu arquivo com privacidade, mas a leitura de documentos está desativada no momento. Digite os dados principais ou envie fotos.",
  "media.fetchFailed": "Não consegui baixar seu arquivo. Por favor, envie de novo.",
  "media.failed":
    "Algo deu errado enquanto eu adicionava seu arquivo. Seu relato está salvo; por favor, envie o arquivo de novo.",
  "media.late":
    "Esse arquivo chegou depois que você confirmou seu relato, então não foi adicionado.",
  "media.hiddenExcluded":
    "Algumas planilhas, linhas ou colunas estavam ocultas, então deixei de fora.",
  "media.partial":
    "Só consegui ler parte desse arquivo. Confira o resumo com atenção antes de confirmar.",
  "media.wordNative":
    "Li o texto do documento do Word, mas não consegui ler suas imagens ou gráficos. Confira o resumo antes de confirmar.",
  "media.spreadsheetNative":
    "Li as células visíveis da planilha, mas não consegui ler suas imagens ou gráficos. Confira o resumo antes de confirmar.",
  "report.askGarden": "Para qual jardim é este relato?",
  "report.askOwnGarden": "Para qual dos seus jardins é este relato?",
  "report.joinAnother": "Entrar em outro jardim",
  "report.changeGarden": "Trocar de jardim",
  "report.gardenTaken": "{garden} é o seu único jardim, então vou usá-lo para este relato.{how}",
  "report.gardenTakenWords": " Envie GARDEN para trocar, ou JOIN para entrar em outro jardim.",
  "report.gardenDropped":
    "Esta conta não está em {garden}, então seu relato precisa de outro jardim.",
  "report.gardenUnlisted":
    "O jardim deste relato não recebe mais relatos pelo chat, então ele precisa de outro jardim.",
  "report.joinFirst":
    "Ainda não vejo {account} em nenhum jardim, então não há para onde enviar este relato. Ele está guardado.\n\nEntre no Jardim Comunitário aqui abaixo, ou peça a um responsável pelo seu jardim para adicionar esta conta. Um jardim em que você acabou de entrar pode levar alguns minutos para aparecer aqui.",
  "report.joinFirstSteward":
    "Ainda não vejo {account} em nenhum jardim, então não há para onde enviar este relato. Ele está guardado.\n\nPeça a um responsável pelo seu jardim para adicionar esta conta. Pode levar alguns minutos para aparecer aqui depois disso.",
  "report.joinAnotherHow":
    "Sua conta {account} pode relatar nos jardins em que está.\n\nPara incluir mais um, entre no Jardim Comunitário aqui abaixo, ou peça a um responsável por outro jardim para adicionar esta conta. Um jardim em que você acabou de entrar pode levar alguns minutos para aparecer aqui.",
  "report.joinAnotherSteward":
    "Sua conta {account} pode relatar nos jardins em que está. Para incluir mais um, peça a um responsável por esse jardim para adicionar esta conta. Pode levar alguns minutos para aparecer aqui depois disso.",
  "report.checkAgain": "Verificar de novo",
  "report.showMyGardens": "Ver meus jardins",
  "report.gardensUnavailable":
    "Não consigo carregar a lista de jardins agora. Sua mensagem está guardada; envie outra mensagem em alguns minutos. Suporte: {support}",
  "report.ownGardensUnavailable":
    "Não consigo carregar seus jardins agora. O problema é do meu lado e seu relato está guardado. Toque em Tentar de novo ou envie qualquer mensagem.",
  "report.questionPosition": "{position} de {total} · ",
  "report.actionAdoptedOne":
    "Entendi: {action} em {garden}. Uma pergunta rápida e depois um resumo para conferir.",
  "report.actionAdoptedMany":
    "Entendi: {action} em {garden}. {count} perguntas rápidas e depois um resumo para conferir.",
  "question.milestoneType": "O que você instalou ou concluiu?",
  "question.milestoneSolar": "Qual foi a potência solar instalada, em kW? Por exemplo, 5 kW.",
  "question.milestoneBattery":
    "Quanta capacidade de bateria você adicionou, em kWh? Por exemplo, 10 kWh.",
  "question.milestoneInternet":
    "Qual é a velocidade da conexão agora, em Mbps? Por exemplo, 50 Mbps.",
  "question.milestoneRetrofit": "Quantas reformas você concluiu?",
  "question.milestoneCommissioning": "Quantos sistemas você testou e entregou?",
  "question.seedlingsPlanted": "Quantas mudas você plantou?",
  "question.seedlingsAndSpecies": "Quantas mudas você plantou, e de quais espécies?",
  "question.participants": "Quantas pessoas participaram?",
  "question.speciesTags": "Quais espécies você plantou?",
  "report.descriptionStale": "\nSua descrição ainda diz {was}. Envie EDIT para mudar o texto.",
  "suggest.last": "Igual à última vez: {action} em {garden}?",
  "suggest.lastGarden": "O mesmo jardim da última vez: {garden}?",
  "suggest.lastAction": "A mesma atividade da última vez: {action}?",
  "suggest.use": "Sim",
  "suggest.change": "Outra coisa",
  "suggest.never": "Não sugerir mais",
  "suggest.off": "Certo, não vou sugerir de novo.",
  "report.accepted": "Tenho:{facts}",
  "report.factNew": "\n• {title}: {now}",
  "report.factChanged": "\n• {title}: {now} (antes: {was})",
  "report.factTime": "Tempo dedicado",
  "report.askAction": "Qual atividade em {garden} descreve melhor o seu trabalho?",
  "report.moreChoices": "Mais opções",
  "report.noActions":
    "{garden} não tem atividades abertas para relato agora. Seu rascunho está guardado. Envie EDIT para escolher outro jardim, ou escreva para {support} se não esperava por isso.",
  "report.catalogUnavailable":
    "Não consegui carregar as atividades de {garden} agora. O problema é do meu lado e seu rascunho está guardado. Toque em Tentar de novo ou envie qualquer mensagem.",
  "report.tryAgain": "Tentar de novo",
  "report.choiceHelp":
    "Não tenho certeza de qual você quer dizer. Toque em uma opção abaixo ou responda com o número dela. Envie HELP para ver tudo o que posso fazer, ou CANCEL para parar este relato.",
  "report.askNumber": "{title} Envie só o número{unit}.",
  "report.askChoice": "{title}",
  "report.askMulti": "{title} Você pode escolher mais de uma, por exemplo: 1, 3.",
  "report.askText": "{title}",
  "report.askExactCount": "Qual foi a quantidade exata?",
  "report.askTime":
    "Quanto tempo você dedicou a este trabalho? Por exemplo: 2 horas ou 45 minutos.",
  "report.askTimeUnit": "Foram {value} horas ou {value} minutos?",
  "report.hours": "Horas",
  "report.minutes": "Minutos",
  "report.askTitle": "Qual título este relato deve ter?",
  "report.askFeedback": "Descreva em uma ou duas frases o trabalho que você fez.",
  "report.askEvidence": "Envie {count} foto(s) do trabalho.",
  "report.evidenceLimit":
    "Esta atividade aceita até {maximum} fotos, então não adicionei a última.",
  "report.evidenceWaiting":
    "Ainda estou esperando {count} foto(s) do trabalho. {how} Vou guardar seu relato por {days} dias depois da sua última resposta.",
  "report.sendPhotos": "Você pode enviar fotos neste chat.",
  "report.sendPhotosTelegram":
    "Você pode enviar fotos neste chat pelo celular ou pelo Telegram Desktop.",
  "report.photosKept":
    "Esta atividade aceita até {maximum} fotos, então seu relato mantém as primeiras {maximum} que você enviou.",
  "report.photoAdded": "Foto recebida ({have} até agora).",
  "report.conflict":
    "Você me disse “{current}” para {field}, mas “{proposed}” foi sugerido a partir de {source}. Qual está certo?",
  "report.keepCurrent": "Manter {current}",
  "report.useProposed": "Usar {proposed}",
  "report.unsupportedInput":
    "{action} precisa de uma lista ({field}) que ainda não consigo coletar no chat. Escolha outra atividade ou envie esta pelo app Green Goods. Seu rascunho está guardado.",
  "report.invalid.not_a_number": "Responda com um número, por exemplo 12.",
  "report.invalid.ambiguous_number":
    "É um número inteiro ou decimal? Escreva sem separador de milhar, por exemplo 1200 ou 1,2.",
  "report.invalid.negative": "Responda com um número igual ou maior que zero.",
  "report.invalid.whole_number":
    "Responda com um número inteiro igual ou maior que um, por exemplo 2.",
  "report.invalid.unit_mismatch":
    "Isto é contado em {unit}, mas você escreveu {stated}. Pode informar em {unit}?",
  "report.invalid.unit_required": "Inclua a unidade, por exemplo 2 horas ou 30 minutos.",
  "report.invalid.too_long": "Ficou um pouco longo. Pode resumir?",
  "report.invalid.empty": "Não recebi uma resposta. Pode tentar de novo?",
  "report.summaryButtonInstruction":
    "Toque em Confirmar para publicar, Editar para mudar algo ou Cancelar.",
  "report.summaryCodeInstruction":
    "Responda CONFIRM {token} para publicar, EDIT para mudar algo ou CANCEL.",
  "publish.consentButtonInstruction": "Toque em Publicar para continuar.",
  "publish.consentCodeInstruction": "Responda PUBLISH {token} para continuar.",
  "review.summaryButtonInstruction":
    "Toque em Confirmar para registrar, Editar para mudar ou Cancelar.",
  "review.summaryCodeInstruction":
    "Responda CONFIRM {token} para registrar, EDIT para mudar ou CANCEL.",
  "report.summary":
    "Confira seu relato para {garden}:\n• Atividade: {action}\n• Título: {title}\n• Tempo dedicado: {time}\n• Descrição: {feedback}{details}\n• Fotos: {photos}\n\nAo publicar, o título, a descrição, os detalhes e as fotos ficam públicos na Arbitrum e no IPFS e não podem ser apagados.{account}\n\nAo confirmar, você concorda em tornar público este relato exato e confirma que tem permissão para compartilhar seu conteúdo e cada adulto identificável. Ele não contém crianças identificáveis nem informações pessoais sensíveis.\n\n{instruction}",
  "report.summaryAccount": "\nSerá publicado pela sua conta {account}.",
  "report.confirm": "Confirmar",
  "report.edit": "Editar",
  "report.cancel": "Cancelar",
  "edit.garden": "Jardim",
  "edit.action": "Atividade",
  "edit.title": "Título",
  "edit.time": "Tempo dedicado",
  "edit.feedback": "Descrição",
  "report.editPrompt": "O que você quer mudar? É só me dizer, por exemplo: “foram 3 horas”.",
  "report.cancelled": "Relato cancelado. O conteúdo não publicado será removido.",
  "report.cancelHint": "Para cancelar este relato, responda CANCEL.",
  "report.nothingToCancel": "Não há nenhum relato em andamento.",
  "report.confirmToken": "Para publicar, responda CONFIRM {token}.",
  "report.frozen": "Este relato está sendo publicado, então não posso mudá-lo agora.",
  "report.alreadyPublished": "Esse relato já foi publicado. Envie NEW para começar outro.",
  "report.newStarted": "Novo relato iniciado. Conte o trabalho que você fez.",
  "report.resumeFirst":
    "Você tem um relato em andamento. Envie CANCEL para descartá-lo ou continue com ele.",
  "report.status": "Seu relato para {garden} está {state}.",
  "state.collecting": "ainda sendo preenchido",
  "state.review": "aguardando sua confirmação",
  "state.authority": "aguardando a verificação da conta",
  "state.preparing": "sendo preparado para publicação",
  "state.signature": "aguardando sua assinatura",
  "state.choice": "aguardando você escolher como publicar",
  "state.publishing": "sendo publicado",
  "report.noStatus": "Você não tem um relato em andamento. Descreva seu trabalho para começar um.",
  "report.expired":
    "Seu relato inacabado expirou após 7 dias sem atividade, então o conteúdo privado foi removido.",
  "link.request":
    "Para publicar, verifique aqui sua conta Green Goods (carteira ou passkey). O link expira em 10 minutos e nunca movimenta fundos.",
  "link.label": "Verificar conta",
  "link.pairHint": "Quando a página mostrar um código, envie só os seis dígitos aqui.",
  "link.otherAccountHint":
    "A página abre com a conta que seu navegador usou por último. Para vincular outra, toque em “Use outra conta” lá.",
  "link.paired": "Sua conta {account} agora está vinculada.{gardens}{next}",
  "link.nextReport":
    "\nAgora conte com suas palavras o trabalho que você fez e envie fotos se tiver.",
  "link.nextReview": " Para ver os trabalhos aguardando revisão, envie REVIEW.",
  "link.nextJoin":
    "\nAinda não a vejo em nenhum jardim. Para relatar, entre no Jardim Comunitário aqui abaixo, ou peça a um responsável pelo seu jardim para adicionar esta conta. Um jardim em que você acabou de entrar pode levar alguns minutos para aparecer aqui.",
  "link.nextJoinSteward":
    "\nAinda não a vejo em nenhum jardim. Para relatar, peça a um responsável pelo seu jardim para adicionar esta conta. Pode levar alguns minutos para aparecer aqui depois disso.",
  "link.gardens": "\nSeus jardins: {gardens}.",
  "link.gardensMore": "{gardens} e mais {count}",
  "link.gardensUnknown": "\nNão consigo carregar seus jardins agora.",
  "link.joinCommunity": "Abra este link para entrar no Jardim Comunitário com {account}.",
  "link.joinCommunityQuestion":
    "Ainda não vejo sua conta neste jardim. Entre no Jardim Comunitário e depois toque em Já entrei.",
  "link.joinCommunityLabel": "Entrar no Jardim Comunitário",
  "link.joined": "Já entrei",
  "link.noGardens":
    "\nAinda não vejo esta conta em um jardim. Se você acabou de entrar, pode levar alguns minutos para aparecer.",
  "link.offer":
    "Olá! Eu ajudo você a relatar o trabalho do jardim no Green Goods. Quer conectar sua conta primeiro, para eu mostrar seus jardins? Você também pode só contar o que fez, e peço para conectar quando você publicar.",
  "link.offerLabel": "Conectar conta",
  "link.offerDeclined":
    "Sem problema. Conte o trabalho que você fez; você pode enviar texto e fotos. Envie CONNECT quando quiser vincular sua conta.{menu}",
  "link.connect":
    "Para conectar sua conta Green Goods (carteira ou passkey), verifique-a aqui. O link expira em 10 minutos e nunca movimenta fundos.",
  "link.connectNamed":
    "{account} está em: {gardens}.\nPara conectá-la a este chat, verifique-a aqui com essa conta. O link expira em 10 minutos e nunca movimenta fundos.",
  "link.connectNamedNoGardens":
    "Ainda não vejo {account} em nenhum jardim.\nPara conectá-la a este chat, verifique-a aqui com essa conta. O link expira em 10 minutos e nunca movimenta fundos.",
  "link.already":
    "Este chat está conectado a {account}.{gardens}\nPara usar outra conta, envie SWITCH.{menu}",
  "link.pairFailed":
    "Esse código não corresponde a nenhuma verificação aberta. Confira o código na página do Green Goods.",
  "link.accountMismatch":
    "Este chat está vinculado a outra conta. Verifique com {account} ou escreva para {support}.",
  "link.accountTaken":
    "Essa conta já está vinculada a outro chat. Se for sua, envie RECOVER pelo chat que você quer usar. Suporte: {support}",
  "publish.consent":
    "Publicar seu relato confirmado em {garden} pela conta {account}? O título, a descrição, os detalhes e as fotos ficam públicos e não podem ser apagados. Ao publicar, você concorda em tornar público este relato exato e confirma que tem permissão para compartilhar seu conteúdo e cada adulto identificável. Ele não contém crianças identificáveis nem informações pessoais sensíveis. {instruction}",
  "publish.publish": "Publicar",
  "publish.signLink": "Abra esta página para revisar e assinar a publicação exata com sua {kind}.",
  "publish.signLabel": "Revisar e publicar",
  "publish.grantOffer":
    "Sua conta com passkey pode permitir que o Green Goods publique seus próximos relatos em {garden} depois que você confirmar cada um aqui: até {count} relatos em 24 horas, só relatos, revogável a qualquer momento. Ou publique só este relato.",
  "publish.grantLater":
    "Da próxima vez, sua conta com passkey pode permitir que o Green Goods publique seus relatos em {garden} depois que você confirmar cada um aqui: até {count} relatos em 24 horas, só relatos, revogável a qualquer momento. Vou perguntar no seu próximo relato.",
  "publish.allowReporting": "Permitir relatos no chat",
  "publish.thisReportOnly": "Publicar só este relato",
  "publish.roleMissing":
    "Sua conta não é jardineira em {garden}, então não posso publicar lá. Seu relato está guardado; peça a um responsável pelo jardim para adicionar você e responda RETRY.",
  "publish.paused":
    "A publicação está pausada agora. Seu relato confirmado está guardado e continuará quando a publicação voltar.",
  "publish.preparationFailed":
    "Não consegui preparar seu relato para publicação. Ele está guardado; responda RETRY para tentar de novo.",
  "publish.sending": "Publicando seu relato agora. Aviso quando estiver na blockchain.",
  "publish.uncertain":
    "Sua publicação foi enviada, mas ainda não consigo confirmá-la na blockchain. Não vou enviá-la duas vezes; aviso quando souber.",
  "publish.unknown":
    "Não recebi resposta da sua carteira, então ainda não sei se foi enviado. Não vou enviar de novo; estou verificando a blockchain e aviso o que encontrar.",
  "publish.unconfirmed":
    "Verifiquei a blockchain e ainda não encontro seu relato, então parei de procurar. Não vou enviá-lo de novo. Se ele não aparecer no jardim, escreva para {support}.",
  "publish.linkExpired":
    "Seu link para publicar expirou antes de qualquer envio, então nada foi publicado. Seu relato está guardado; responda RETRY para receber um link novo.",
  "publish.stillConfirming": "{stillConfirming} Aviso quando seu relato for publicado.",
  "publish.safeSigners":
    "{safeSigners}. {safeSignersDetail} Aviso quando seu relato for publicado.",
  "publish.publishedChecking":
    "Seu relato foi publicado. A equipe do Green Goods está verificando o registro dele, então ainda não posso enviar o link. Você não precisa assinar nem enviar nada de novo.",
  "publish.attestationUnread":
    "A transação está confirmada, mas ainda não consigo ler os detalhes da atestação, então parei de verificar. Você não precisa assinar nem enviar nada de novo. Se seu relato não aparecer no jardim, escreva para {support}.",
  "publish.rejected":
    "A assinatura foi recusada, então nada foi publicado. Aqui está seu relato de novo; confirme quando quiser.",
  "publish.reverted":
    "A publicação falhou na blockchain. Seu relato está guardado; confira e confirme de novo para tentar outra vez.",
  "publish.confirmed":
    "A transação está confirmada. Estou verificando os detalhes da atestação e envio o link quando tiver. Você não precisa assinar nem enviar nada de novo.",
  "publish.viewAttestation": "Ver atestação",
  "publish.viewTransaction": "Ver transação",
  "publish.published": "Seu relato foi publicado ✅",
  "grant.active":
    "Os relatos pelo chat estão ativos para {garden} até {until}. Ainda vou pedir que você confirme cada relato.",
  "grant.checking":
    "Ainda não sei se o envio foi feito. Estou verificando na rede e não vou enviar de novo. Aviso quando souber mais.",
  "link.mediaLimit":
    "Ainda não consigo vincular essas conversas. Juntas, elas têm muitos arquivos na fila ou salvos.",
  "grant.unavailable":
    "Não posso publicar isto pelo chat: a permissão de relato está pausada, esgotada ou terminou. Confirme de novo e eu envio uma página para você assinar.",
  "grant.paused":
    "A permissão de relatos está pausada. Vou pedir que você publique com sua passkey.",
  "grant.spent":
    "A permissão de relatos deste jardim se esgotou por enquanto. Vou pedir que você publique com sua passkey.",
  "review.pendingList": "Trabalhos aguardando sua revisão em {garden}. Escolha um para começar:",
  "review.none": "Não há trabalhos aguardando sua revisão.",
  "review.resumeFirst":
    "Você tem uma revisão em andamento. Envie CANCEL para descartá-la ou continue com ela.",
  "review.askDecision":
    "Você aprova ou rejeita “{title}” de {gardener}? Você pode dar seu nível de confiança e seu comentário na mesma resposta.",
  "review.approve": "Aprovar",
  "review.reject": "Rejeitar",
  "review.askConfidence": "Qual é a sua confiança neste trabalho?",
  "review.confidence.1": "Baixa",
  "review.confidence.2": "Média",
  "review.confidence.3": "Alta",
  "review.askFeedback":
    "Adicione um comentário para quem fez o trabalho (será público). Ao aprovar, você pode responder SKIP.",
  "review.summary":
    "Sua revisão de “{title}” em {garden}:\n• Decisão: {decision}\n• Confiança: {confidence}\n• Comentário: {feedback}\n• Método: revisão humana\n\nA decisão e o comentário ficam públicos na Arbitrum.\n{instruction}",
  "review.selfReview": "Você não pode revisar o seu próprio trabalho.",
  "review.notSteward":
    "Sua conta não é responsável por {garden}, então você não pode revisar este trabalho.",
  "review.notOperator":
    "Sua conta não é responsável por nenhum jardim, então não há trabalhos para você revisar.",
  "review.recorded": "Sua revisão foi registrada ✅",
  "review.viewWork": "Ver o trabalho",
  "account.wallet": "carteira",
  "account.passkey": "chave de acesso",
  "review.link":
    "Para revisar trabalhos, verifique aqui sua conta existente do Green Goods (carteira ou chave de acesso). O link expira em 10 minutos e nunca movimenta fundos.",
  "review.confidence.0": "Nenhuma",
  "review.askRejectionFeedback":
    "Diga ao jardineiro por que você está rejeitando este trabalho (será público).",
  "review.noFeedback": "(nenhum)",
  "review.feedbackInvalid": "Envie um comentário de até 2.000 caracteres.",
  "review.frozen": "Esta revisão não pode ser alterada agora porque já está sendo registrada.",
  "review.confirmToken":
    "Para registrar sua revisão, responda CONFIRM {token} exatamente como aparece no resumo.",
  "review.cancelled": "Revisão cancelada. Nada foi registrado.",
  "review.signLink": "Abra esta página para conferir e assinar sua decisão com sua {kind}.",
  "review.signLabel": "Conferir e assinar",
  "review.grantLink":
    "Abra esta página para registrar esta decisão confirmada e permitir até 5 revisões, incluindo esta, para este jardim durante 1 hora. Você precisa confirmar cada revisão separadamente no chat.",
  "review.grantLabel": "Permitir revisões no chat",
  "review.rejectedBeforeSend":
    "A assinatura foi recusada, então sua revisão não foi registrada. Aqui está ela de novo; confirme quando quiser.",
  "review.reverted":
    "O registro da sua revisão falhou na blockchain. Confira e confirme novamente para tentar de novo.",
  "review.unconfirmed":
    "Verifiquei a blockchain e ainda não encontro sua revisão, então parei de procurar. Não vou enviá-la de novo. Se ela não aparecer no trabalho, escreva para {support}.",
  "review.stillConfirming": "{stillConfirming} Aviso quando sua revisão for registrada.",
  "review.safeSigners":
    "{safeSigners}. {safeSignersDetail} Aviso quando sua revisão for registrada.",
  "review.recordedChecking":
    "Sua revisão foi registrada. A equipe do Green Goods está verificando o registro dela, então ainda não posso enviar o link. Você não precisa assinar nem enviar nada de novo.",
  "review.linkExpired":
    "Seu link para assinar expirou antes de qualquer envio, então sua revisão não foi registrada. Sua decisão está guardada; responda RETRY para receber um link novo.",
  "review.attestationUnread":
    "A transação está confirmada, mas ainda não consigo ler os detalhes da atestação, então parei de verificar. Você não precisa assinar nem enviar nada de novo. Se sua revisão não aparecer no trabalho, escreva para {support}.",
  "recovery.started":
    "Para mover sua conta Green Goods para este chat, abra esta página e verifique a conta que você usava antes. O link expira em 10 minutos.",
  "recovery.code": "Digite este código na página de recuperação do Green Goods: {code}",
  "recovery.completed":
    "Este chat agora está vinculado à sua conta. O chat antigo não tem mais acesso e qualquer permissão de relatos fica pausada até você aprová-la de novo.",
  "recovery.label": "Mover minha conta",
  "recovery.alreadyLinked": "Este chat já está vinculado a {account}. Não há nada para mover.",
  "recovery.draftOpen":
    "Primeiro termine ou cancele o relato deste chat e depois envie RECOVER de novo.",
  "recovery.suspended":
    "O acesso deste chat está pausado enquanto sua conta é movida para outro chat. Suporte: {support}",
  "error.generic": "Algo deu errado do meu lado. Seu relato está guardado. Suporte: {support}",
};
