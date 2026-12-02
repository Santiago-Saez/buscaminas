# Buscaminas 💣

Juego jugable en el navegador, sin dependencias ni build.

## Cómo jugar

```bash
cd buscaminas
python3 -m http.server 8000
# abrir http://localhost:8000
```

O abre `index.html` directamente en el navegador.

## Controles

- Clic izquierdo: revelar. Clic en número abierto (*chord*): revelar vecinos.
- Clic derecho / pulsación larga (táctil): bandera. Hay botón «🚩 modo» para móviles.
- Cara 🙂 / «Nuevo juego»: reiniciar.

## Requisitos implementados

- **Tres dificultades + personalizado**: Principiante 9×9/10, Intermedio 16×16/40,
  Experto 30×16/99, y filas/columnas 8–30 con validación
  (`minas ≤ filas·columnas − 9` para reservar la zona segura).
- **Primer clic nunca mina y siempre abre área**: el tablero se genera *después*
  del primer clic excluyendo su zona 3×3, luego el centro es 0 y la cascada abre.
- **Cascada iterativa** (`floodRevealIterative` en `app.js`): pila explícita con
  `while (stack.length)`, cero recursión — aguanta 30×30 vacíos sin desbordar.
- **Tableros resolubles sin adivinar (opcional, por defecto ON)**: tras generar,
  `isSolvableFrom()` simula un jugador lógico (regla básica + regla de
  subconjuntos) desde la apertura inicial; si se estanca, se regenera
  (hasta 60–150 intentos con cesión a la UI). Si se agota, avisa en la barra
  de estado y usa el mejor esfuerzo.
- **Cronómetro, contador de banderas y récords**: HUD con ⏱️/🚩, cara de
  estado, modal de victoria/derrota y mejores tiempos por dificultad
  (incluye personalizados, claveados por dimensiones y minas) en
  `localStorage` (`buscaminas_best_v1`).

## Archivos

- `index.html` — estructura y paneles.
- `styles.css` — tema oscuro responsive.
- `app.js` — lógica: generación, solver, juego, récords.
  Núcleo expuesto en consola como `window.Mines` para depurar.
