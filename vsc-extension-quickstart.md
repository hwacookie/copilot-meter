

# Copilot Meter VS Code Extension

## Was ist in diesem Ordner?

* `package.json` – Manifest mit Extension-Definition, Settings und Command.
* `src/extension.ts` – Hauptlogik: Statusbar, API-Fetch, Polling, Command.

## Setup

* Empfohlene Extensions installieren: `amodio.tsl-problem-matcher`, `ms-vscode.extension-test-runner`, `dbaeumer.vscode-eslint`.

## Entwicklung & Testen

1. Öffne das Projekt in VS Code.
2. Drücke `F5` (oder: Run & Debug → "Run Extension"), um eine Extension Development Host-Instanz zu starten.
3. In der neuen Instanz:
   * Öffne die Einstellungen (Cmd+,) und suche nach "Copilot Meter".
   * Trage deinen GitHub Token und Username unter `copilot-meter.githubToken` und `copilot-meter.username` ein.
   * Die Statusbar zeigt: `$(graph) H: ... | T: ... | M: ...` (wird alle 10 Minuten aktualisiert).
   * Über das Command Palette (`Cmd+Shift+P`) kannst du `Copilot Meter: Refresh` ausführen, um sofort zu aktualisieren.
4. Setze Breakpoints in `src/extension.ts` und nutze die Debug-Konsole für Logs.

## Änderungen testen

* Nach Code-Änderungen in `src/extension.ts` einfach die Extension Development Host-Instanz neu starten oder reloaden (`Cmd+R`).

## API-Dokumentation

* Die vollständige API findest du in `node_modules/@types/vscode/index.d.ts`.

## Tests ausführen

* [Extension Test Runner](https://marketplace.visualstudio.com/items?itemName=ms-vscode.extension-test-runner) installieren.
* "watch"-Task via **Tasks: Run Task** starten, damit Tests erkannt werden.
* Im Testing-View Tests ausführen oder Hotkey `Cmd + ; A` nutzen.
* Testresultate erscheinen im Test Results View.
* Tests liegen in `src/test/extension.test.ts` oder weiteren `**.test.ts`-Dateien im `test`-Ordner.

## Weiterführendes

* [Extension bundlen](https://code.visualstudio.com/api/working-with-extensions/bundling-extension) für kleinere Größe und schnelleren Start.
* [Extension veröffentlichen](https://code.visualstudio.com/api/working-with-extensions/publishing-extension).
* [CI einrichten](https://code.visualstudio.com/api/working-with-extensions/continuous-integration) für automatisierte Builds.
