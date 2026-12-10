# Store listings in Italian, Spanish, German and French

The English listing is in [store-listing.md](store-listing.md); these say the same in four more
languages. Same rule as there: categories, never a roster of vendor names (the Chrome Web Store
rejects a description it reads as keyword stuffing).

**Firefox AMO.** Developer Hub, Contextia, *Edit product page*, then the language menu at the top
of the page: pick the language, paste the summary and the description, save. Works today.

**Chrome Web Store.** The *Store listing* tab offers one language for each `_locales` folder in
the uploaded package. The package has those folders from the release after 2.4.1; once it is
uploaded, pick each language in the menu at the top of the tab and paste the description. The
summary comes from the package itself.

---

## Italiano

**Summary**

Blocca chiavi API, token e password prima che finiscano in ChatGPT o Claude. Tutto sul tuo dispositivo: niente lascia il tuo computer.

**Description**

Contextia è una protezione locale che segnala i segreti nel messaggio che stai scrivendo a una chat AI, prima che lascino il tuo computer.

Chi sviluppa incolla codice, log e configurazioni nelle chat AI ogni giorno, e allega file .env, log e file di configurazione. Spesso contengono chiavi API attive, token, chiavi private e stringhe di connessione. Contextia li trova nel momento in cui scrivi, incolli o alleghi, interamente sul tuo dispositivo.

Cosa fa:
• Riconosce oltre 100 tipi di credenziali: chiavi dei provider cloud, token di repository e registri di pacchetti, chiavi di servizi di pagamento e messaggistica, chiavi dei provider AI, chiavi private PEM, segreti nei file .env, stringhe di connessione ai database e JWT.
• Se vuoi, segnala anche i dati personali: numeri di carta verificati con il checksum, IBAN e codici identificativi nazionali. Disattivato finché non lo attivi tu.
• Spiega perché ogni elemento è stato segnalato.
• Sottolinea il testo in questione e offre Oscura, Consenti una volta, Consenti tutto o Consenti sempre questo schema.
• Controlla i file di testo che alleghi, trascini o incolli in una chat prima che il sito li riceva, e può allegare al loro posto una copia oscurata: stesso nome, formato e codifica, cambiano solo i valori segreti. Immagini, PDF e altri file binari passano senza modifiche.
• Puoi aggiungere valori ed espressioni regolari da oscurare sempre.
• Quattro modalità: Avvisa, Oscura prima dell'invio, Blocca finché non risolvi, Disattivato.
• Tiene sul tuo dispositivo un registro locale e dei contatori. Mai il valore del segreto.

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

Detecta claves API, tokens y contraseñas antes de que lleguen a ChatGPT o Claude. Todo en tu dispositivo: nada sale de tu equipo.

**Description**

Contextia es una protección local que avisa de los secretos en el mensaje que escribes a un chat de IA, antes de que salgan de tu equipo.

Quien desarrolla pega código, registros y configuraciones en chats de IA todos los días, y adjunta archivos .env, registros y archivos de configuración. A menudo contienen claves API activas, tokens, claves privadas y cadenas de conexión. Contextia los detecta en el momento en que escribes, pegas o adjuntas, por completo en tu dispositivo.

Qué hace:
• Reconoce más de 100 tipos de credenciales: claves de proveedores en la nube, tokens de repositorios y registros de paquetes, claves de servicios de pago y mensajería, claves de proveedores de IA, claves privadas PEM, secretos de archivos .env, cadenas de conexión a bases de datos y JWT.
• Si quieres, también avisa de datos personales: números de tarjeta comprobados con su dígito de control, IBAN y números de identificación nacionales. Desactivado hasta que lo actives.
• Explica por qué se ha marcado cada coincidencia.
• Subraya el texto y ofrece Ocultar, Permitir una vez, Permitir todo o Permitir siempre este patrón.
• Revisa los archivos de texto que adjuntas, arrastras o pegas en un chat antes de que el sitio los reciba, y puede adjuntar en su lugar una copia oculta: mismo nombre, formato y codificación, solo cambian los valores secretos. Las imágenes, los PDF y otros archivos binarios pasan sin cambios.
• Puedes añadir tus propios valores y expresiones regulares para ocultarlos siempre.
• Cuatro modos: Avisar, Ocultar antes de enviar, Bloquear hasta resolver o Desactivado.
• Guarda en tu dispositivo un registro local y contadores. Nunca el valor del secreto.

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

Erkennt API-Schlüssel, Tokens und Passwörter, bevor sie in ChatGPT oder Claude landen. Alles lokal: nichts verlässt deinen Rechner.

**Description**

Contextia ist ein lokaler Schutz, der Geheimnisse in der Nachricht an einen KI-Chat markiert, bevor sie deinen Rechner verlassen.

Wer entwickelt, fügt jeden Tag Code, Logs und Konfigurationen in KI-Chats ein und hängt .env-Dateien, Logs und Konfigurationsdateien an. Darin stehen oft aktive API-Schlüssel, Tokens, private Schlüssel und Verbindungszeichenfolgen. Contextia erkennt sie beim Tippen, Einfügen oder Anhängen, vollständig auf deinem Gerät.

Was es tut:
• Erkennt über 100 Arten von Zugangsdaten: Schlüssel von Cloud-Anbietern, Tokens für Repositorys und Paket-Registries, Schlüssel von Zahlungs- und Messaging-Diensten, Schlüssel von KI-Anbietern, private PEM-Schlüssel, Geheimnisse aus .env-Dateien, Datenbank-Verbindungszeichenfolgen und JWTs.
• Auf Wunsch auch personenbezogene Daten: per Prüfziffer geprüfte Kartennummern, IBANs und nationale Kennnummern. Aus, bis du es einschaltest.
• Erklärt, warum ein Treffer markiert wurde.
• Unterstreicht die Stelle und bietet Schwärzen, Einmal erlauben, Alle erlauben oder Dieses Muster immer erlauben.
• Prüft Textdateien, die du in einen Chat hängst, ziehst oder einfügst, bevor die Seite sie bekommt, und kann stattdessen eine geschwärzte Kopie anhängen: gleicher Name, gleiches Format, gleiche Kodierung, nur die geheimen Werte ersetzt. Bilder, PDFs und andere Binärdateien gehen unverändert durch.
• Eigene Werte und reguläre Ausdrücke lassen sich hinzufügen, die immer geschwärzt werden.
• Vier Modi: Warnen, Vor dem Senden schwärzen, Blockieren bis geklärt, Aus.
• Führt ein lokales Protokoll und Zähler auf deinem Gerät. Nie den geheimen Wert selbst.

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

Repère clés API, jetons et mots de passe avant qu'ils n'arrivent dans ChatGPT ou Claude. Tout en local : rien ne quitte votre machine.

**Description**

Contextia est une protection locale qui signale les secrets dans le message que vous écrivez à un chat d'IA, avant qu'ils ne quittent votre machine.

Les développeurs collent chaque jour du code, des journaux et des configurations dans des chats d'IA, et y joignent des fichiers .env, des journaux et des fichiers de configuration. Ils contiennent souvent des clés API actives, des jetons, des clés privées et des chaînes de connexion. Contextia les repère au moment où vous tapez, collez ou joignez un fichier, entièrement sur votre appareil.

Ce qu'il fait :
• Reconnaît plus de 100 types d'identifiants : clés de fournisseurs cloud, jetons de dépôts et de registres de paquets, clés de services de paiement et de messagerie, clés de fournisseurs d'IA, clés privées PEM, secrets de fichiers .env, chaînes de connexion aux bases de données et JWT.
• Si vous le souhaitez, signale aussi les données personnelles : numéros de carte vérifiés par leur clé de contrôle, IBAN et numéros d'identification nationaux. Désactivé tant que vous ne l'activez pas.
• Explique pourquoi chaque élément a été signalé.
• Souligne le texte concerné et propose Masquer, Autoriser une fois, Tout autoriser ou Toujours autoriser ce motif.
• Vérifie les fichiers texte que vous joignez, déposez ou collez dans un chat avant que le site ne les reçoive, et peut joindre à leur place une copie masquée : même nom, même format, même encodage, seules les valeurs secrètes changent. Les images, les PDF et les autres fichiers binaires passent sans modification.
• Vous pouvez ajouter vos propres valeurs et expressions régulières à toujours masquer.
• Quatre modes : Avertir, Masquer avant l'envoi, Bloquer jusqu'à résolution, Désactivé.
• Tient un journal local et des compteurs sur votre appareil. Jamais la valeur du secret.

Confidentialité par conception :
• Rien ne quitte votre machine. Pas de compte, pas de serveur, pas de télémétrie, pas de tiers.
• Aucune requête réseau par défaut. Vous pouvez envoyer les compteurs (jamais le secret) à un tableau de bord sur votre propre machine via loopback : désactivé tant que vous ne l'activez pas, et toute adresse autre que loopback est refusée.
• Ne fonctionne que sur les chats d'IA listés dans les autorisations. Tout autre site (Microsoft 365 Copilot, par exemple) est ajouté par vous dans les réglages, un site à la fois, et le navigateur vous demande d'abord l'accès.
• Navigateurs gérés : chaque réglage peut être fixé et verrouillé par la stratégie de votre organisation.
• Open source sous licence Apache 2.0. Chaque ligne est consultable : https://github.com/sbr0nch/contextia

Contextia est un filet de sécurité, pas une garantie : la détection repose sur des règles et peut laisser passer quelque chose. Utilisez-le comme une protection de plus, pas comme la preuve qu'un texte est propre.
