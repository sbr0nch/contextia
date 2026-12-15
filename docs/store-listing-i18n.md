# Store listings in Italian, Spanish, German and French

The English listing is in [store-listing.md](store-listing.md); these say the same in four more
languages. Same rule as there: categories, never a roster of vendor names (the Chrome Web Store
rejects a description it reads as keyword stuffing).

**Firefox AMO.** Developer Hub, Contextia, *Edit product page*, then the language menu at the top
of the page: pick the language, paste the summary and the description, save. Works today.

**Chrome Web Store.** The *Store listing* tab offers one language for each `_locales` folder in
the uploaded package. The package has those folders from 2.4.2 on; once it is
uploaded, pick each language in the menu at the top of the tab and paste the description. The
summary comes from the package itself.

---

## Italiano

**Summary**

Tiene chiavi, password e dati personali fuori dalle chat AI, nel testo e nei file che alleghi. Tutto sul tuo dispositivo.

**Description**

Contextia controlla quello che mandi a una chat AI prima che il sito lo riceva: quello che scrivi, quello che incolli e i file che alleghi. Tutto sul tuo dispositivo.

Cosa vedi:
• Una chiave, una password o un token nel messaggio viene sottolineato mentre scrivi. Puoi oscurarlo, consentirlo una volta o consentirlo sempre.
• I valori sostituiti diventano segnaposto che dicono cosa c'era, [EMAIL_1], [IBAN_2], lo stesso segnaposto per lo stesso valore, così l'AI distingue ancora le persone. Prima di inviare puoi vedere cosa riceverà l'AI.
• Nella risposta, passa sopra un segnaposto per vederne il valore, e Ctrl+C copia la risposta con i tuoi valori al loro posto. I valori restano solo nella memoria della scheda, non vengono mai salvati e spariscono quando la chiudi.
• Rimetti un valore quando vuoi davvero inviarlo.
• Seleziona un nome, clic destro, e sostituiscilo con un segnaposto, oppure aggiungilo alla tua lista perché venga trovato in ogni chat. La lista può anche arrivare da un file CSV di clienti e progetti.
• I file allegati vengono letti sul tuo dispositivo: file di testo (.env, log, configurazioni, CSV) e file Word, Excel, PowerPoint e OpenDocument. Allega una copia oscurata (lo stesso file, ancora un file Word o Excel, con solo i valori sostituiti), allegalo comunque o lascialo fuori. Immagini e PDF non vengono letti.
• Quattro modalità: Avvisa, Oscura prima dell'invio, Blocca finché non risolvi, Disattivato.

Cosa trova:
• Oltre 100 tipi di credenziali: chiavi dei provider cloud, token di repository e registri di pacchetti, chiavi di servizi di pagamento e messaggistica, chiavi dei provider AI, chiavi private, segreti nei file .env, stringhe di connessione ai database e JWT. Ogni segnalazione dice perché.
• Con Dati personali attivo: indirizzi e-mail, numeri di telefono, IBAN, numeri di carta, indirizzi, e numeri di identità, fiscali e di previdenza sociale di 17 paesi europei e non, ognuno verificato con la sua cifra di controllo. Disattivato finché non lo attivi tu.
• I tuoi valori ed espressioni, oscurati sempre.
• Se vuoi, un testo che si dichiara riservato.

Privacy per come è costruito:
• Niente lascia il tuo computer. Nessun account, nessun server, nessuna telemetria, nessuna terza parte.
• Nessuna richiesta di rete di base. Puoi inviare i conteggi (mai il segreto) a una dashboard sul tuo stesso computer tramite loopback: è disattivato finché non lo attivi e rifiuta qualsiasi indirizzo che non sia loopback.
• Funziona solo sulle chat AI elencate nei permessi. Un altro sito (Microsoft 365 Copilot, per esempio) lo aggiungi tu nelle impostazioni, un sito alla volta, e il browser ti chiede il permesso.
• Browser gestiti: ogni impostazione può essere fissata e bloccata dalla policy della tua organizzazione.
• Open source con licenza Apache 2.0. Puoi controllare ogni riga: https://github.com/sbr0nch/contextia

Contextia è una rete di sicurezza, non una garanzia: il riconoscimento si basa su regole e può non vedere qualcosa. Usalo come protezione in più, non come prova che un testo sia pulito.

---

## Español

**Summary**

Mantiene claves, contraseñas y datos personales fuera de los chats de IA, en el texto y los adjuntos. Todo en tu equipo.

**Description**

Contextia revisa lo que envías a un chat de IA antes de que el sitio lo reciba: lo que escribes, lo que pegas y los archivos que adjuntas. Todo en tu dispositivo.

Lo que ves:
• Una clave, una contraseña o un token en tu mensaje se subraya mientras escribes. Ocúltalo, permítelo una vez o permítelo siempre.
• Los valores sustituidos se convierten en marcadores que dicen qué había, [EMAIL_1], [IBAN_2], el mismo marcador para el mismo valor, para que la IA siga distinguiendo a las personas. Antes de enviar puedes ver lo que recibirá la IA.
• En la respuesta, pasa el ratón por un marcador para ver su valor, y Ctrl+C copia la respuesta con tus valores en su sitio. Los valores solo están en la memoria de la pestaña, nunca se guardan y desaparecen al cerrarla.
• Vuelve a poner un valor cuando de verdad quieras enviarlo.
• Selecciona un nombre, clic derecho, y sustitúyelo por un marcador, o añádelo a tu lista para que se encuentre en todos los chats. La lista también puede venir de un archivo CSV de clientes y proyectos.
• Los archivos adjuntos se leen en tu dispositivo: archivos de texto (.env, registros, configuraciones, CSV) y archivos de Word, Excel, PowerPoint y OpenDocument. Adjunta una copia oculta (el mismo archivo, todavía un Word o un Excel, con solo los valores sustituidos), adjúntalo igualmente o déjalo fuera. Las imágenes y los PDF no se leen.
• Cuatro modos: Avisar, Ocultar antes de enviar, Bloquear hasta resolver o Desactivado.

Lo que encuentra:
• Más de 100 tipos de credenciales: claves de proveedores en la nube, tokens de repositorios y registros de paquetes, claves de servicios de pago y mensajería, claves de proveedores de IA, claves privadas, secretos de archivos .env, cadenas de conexión a bases de datos y JWT. Cada aviso dice por qué.
• Con Datos personales activado: direcciones de correo, números de teléfono, IBAN, números de tarjeta, direcciones postales, y números de identidad, fiscales y de seguridad social de 17 países europeos y de otros lugares, cada uno comprobado con su dígito de control. Desactivado hasta que lo actives.
• Tus propios valores y patrones, ocultos siempre.
• Si quieres, un texto que se declara confidencial.

Privacidad desde el diseño:
• Nada sale de tu equipo. Sin cuentas, sin servidores, sin telemetría, sin terceros.
• Ninguna petición de red por defecto. Puedes enviar los recuentos (nunca el secreto) a un panel en tu propio equipo por loopback: está desactivado hasta que lo actives y rechaza cualquier dirección que no sea loopback.
• Solo funciona en los chats de IA que aparecen en los permisos. Otro sitio (Microsoft 365 Copilot, por ejemplo) lo añades tú en los ajustes, de uno en uno, y el navegador te pide permiso.
• Navegadores gestionados: cada ajuste puede fijarlo y bloquearlo la política de tu organización.
• Código abierto con licencia Apache 2.0. Revisa cada línea: https://github.com/sbr0nch/contextia

Contextia es una red de seguridad, no una garantía: la detección se basa en reglas y puede pasar algo por alto. Úsalo como una protección más, no como prueba de que un texto está limpio.

---

## Deutsch

**Summary**

Hält Schlüssel, Passwörter und Personendaten aus KI-Chats fern, im Text und in Anhängen. Alles lokal auf deinem Gerät.

**Description**

Contextia prüft, was du an einen KI-Chat schickst, bevor die Seite es bekommt: was du tippst, was du einfügst und die Dateien, die du anhängst. Alles auf deinem Gerät.

Was du siehst:
• Ein Schlüssel, ein Passwort oder ein Token in deiner Nachricht wird beim Tippen unterstrichen. Schwärzen, einmal erlauben oder immer erlauben.
• Ersetzte Werte werden zu Platzhaltern, die sagen, was dort stand, [EMAIL_1], [IBAN_2], derselbe Platzhalter für denselben Wert, damit die KI Personen weiter auseinanderhält. Vor dem Senden siehst du, was die KI bekommt.
• In der Antwort zeigt ein Platzhalter beim Darüberfahren seinen Wert, und Strg+C kopiert die Antwort mit deinen Werten. Die Werte liegen nur im Speicher des Tabs, werden nie gespeichert und sind weg, wenn du ihn schließt.
• Einen Wert zurücksetzen, wenn du ihn wirklich senden willst.
• Einen Namen markieren, Rechtsklick, und durch einen Platzhalter ersetzen oder in deine Liste aufnehmen, damit er in jedem Chat gefunden wird. Die Liste kann auch aus einer CSV-Datei mit Kunden und Projekten kommen.
• Angehängte Dateien werden auf deinem Gerät gelesen: Textdateien (.env, Logs, Konfigurationen, CSV) und Word-, Excel-, PowerPoint- und OpenDocument-Dateien. Eine geschwärzte Kopie anhängen (dieselbe Datei, weiterhin eine Word- oder Excel-Datei, nur die Werte ersetzt), trotzdem anhängen oder weglassen. Bilder und PDFs werden nicht gelesen.
• Vier Modi: Warnen, Vor dem Senden schwärzen, Blockieren bis geklärt, Aus.

Was es findet:
• Über 100 Arten von Zugangsdaten: Schlüssel von Cloud-Anbietern, Tokens für Repositorys und Paket-Registries, Schlüssel von Zahlungs- und Messaging-Diensten, Schlüssel von KI-Anbietern, private Schlüssel, Geheimnisse aus .env-Dateien, Datenbank-Verbindungszeichenfolgen und JWTs. Jeder Treffer sagt, warum.
• Mit eingeschalteten Personendaten: E-Mail-Adressen, Telefonnummern, IBANs, Kartennummern, Adressen sowie Ausweis-, Steuer- und Sozialversicherungsnummern aus 17 europäischen und weiteren Ländern, jede mit ihrer Prüfziffer geprüft. Aus, bis du es einschaltest.
• Deine eigenen Werte und Muster, immer geschwärzt.
• Auf Wunsch ein Text, der sich selbst als vertraulich bezeichnet.

Datenschutz durch die Bauweise:
• Nichts verlässt deinen Rechner. Kein Konto, keine Server, keine Telemetrie, keine Dritten.
• Standardmäßig keine einzige Netzwerkanfrage. Wahlweise lassen sich die Zahlen (nie das Geheimnis) über Loopback an ein Dashboard auf deinem eigenen Rechner spiegeln: aus, bis du es einschaltest, und jede Adresse außer Loopback wird abgelehnt.
• Läuft nur auf den KI-Chats aus den Berechtigungen. Jede andere Seite (zum Beispiel Microsoft 365 Copilot) fügst du selbst in den Einstellungen hinzu, eine nach der anderen, und der Browser fragt dich vorher.
• Verwaltete Browser: Jede Einstellung kann per Richtlinie deiner Organisation gesetzt und gesperrt werden.
• Open Source unter der Apache-2.0-Lizenz. Jede Zeile ist einsehbar: https://github.com/sbr0nch/contextia

Contextia ist ein Sicherheitsnetz, keine Garantie: Die Erkennung beruht auf Regeln und kann etwas übersehen. Nutze es als zusätzlichen Schutz, nicht als Beweis, dass ein Text sauber ist.

---

## Français

**Summary**

Garde clés, mots de passe et données personnelles hors des chats d'IA, dans le texte et les fichiers joints. Tout en local.

**Description**

Contextia vérifie ce que vous envoyez à un chat d'IA avant que le site ne le reçoive : ce que vous tapez, ce que vous collez et les fichiers que vous joignez. Le tout sur votre appareil.

Ce que vous voyez :
• Une clé, un mot de passe ou un jeton dans votre message est souligné pendant la frappe. Masquez-le, autorisez-le une fois ou toujours.
• Les valeurs remplacées deviennent des marqueurs qui disent ce qu'il y avait, [EMAIL_1], [IBAN_2], le même marqueur pour la même valeur, pour que l'IA distingue toujours les personnes. Avant d'envoyer, vous voyez ce que l'IA recevra.
• Dans la réponse, survolez un marqueur pour voir sa valeur, et Ctrl+C copie la réponse avec vos valeurs remises. Les valeurs restent dans la mémoire de l'onglet, ne sont jamais enregistrées et disparaissent à sa fermeture.
• Remettez une valeur quand vous voulez vraiment l'envoyer.
• Sélectionnez un nom, clic droit, et remplacez-le par un marqueur, ou ajoutez-le à votre liste pour qu'il soit trouvé dans chaque chat. La liste peut aussi venir d'un fichier CSV de clients et de projets.
• Les fichiers joints sont lus sur votre appareil : fichiers texte (.env, journaux, configurations, CSV) et fichiers Word, Excel, PowerPoint et OpenDocument. Joignez une copie masquée (le même fichier, toujours un Word ou un Excel, seules les valeurs remplacées), joignez-le quand même ou laissez-le de côté. Les images et les PDF ne sont pas lus.
• Quatre modes : Avertir, Masquer avant l'envoi, Bloquer jusqu'à résolution, Désactivé.

Ce qu'il trouve :
• Plus de 100 types d'identifiants : clés de fournisseurs cloud, jetons de dépôts et de registres de paquets, clés de services de paiement et de messagerie, clés de fournisseurs d'IA, clés privées, secrets de fichiers .env, chaînes de connexion aux bases de données et JWT. Chaque signalement dit pourquoi.
• Avec Données personnelles activé : adresses e-mail, numéros de téléphone, IBAN, numéros de carte, adresses postales, et numéros d'identité, fiscaux et de sécurité sociale de 17 pays européens et autres, chacun vérifié par sa clé de contrôle. Désactivé tant que vous ne l'activez pas.
• Vos propres valeurs et motifs, toujours masqués.
• Si vous le souhaitez, un texte qui se dit confidentiel.

Confidentialité par conception :
• Rien ne quitte votre machine. Pas de compte, pas de serveur, pas de télémétrie, pas de tiers.
• Aucune requête réseau par défaut. Vous pouvez envoyer les compteurs (jamais le secret) à un tableau de bord sur votre propre machine via loopback : désactivé tant que vous ne l'activez pas, et toute adresse autre que loopback est refusée.
• Ne fonctionne que sur les chats d'IA listés dans les autorisations. Tout autre site (Microsoft 365 Copilot, par exemple) est ajouté par vous dans les réglages, un site à la fois, et le navigateur vous demande d'abord l'accès.
• Navigateurs gérés : chaque réglage peut être fixé et verrouillé par la stratégie de votre organisation.
• Open source sous licence Apache 2.0. Chaque ligne est consultable : https://github.com/sbr0nch/contextia

Contextia est un filet de sécurité, pas une garantie : la détection repose sur des règles et peut laisser passer quelque chose. Utilisez-le comme une protection de plus, pas comme la preuve qu'un texte est propre.
