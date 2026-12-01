# Impostor

Juego social para jugar en persona. Todos los jugadores reciben la misma palabra secreta en su teléfono, menos uno o más impostores, que no la conocen y tienen que disimular. La conversación ocurre cara a cara: la web solo reparte las palabras y lleva las rondas y los turnos.

## Cómo se juega

1. Alguien crea una partida y comparte el código de 5 caracteres, el link de invitación o, si la partida es pública, la deja a la vista en la pantalla de inicio.
2. Los demás se unen con su nombre.
3. El host inicia la ronda. Cada jugador ve su palabra, o el aviso de que es impostor.
4. Por turnos, cada uno dice algo relacionado con la palabra sin revelarla. El host pasa el turno.
5. Cuando el grupo descubre a un impostor, el host lo marca. Con todos descubiertos, o cuando el host quiera, pasa a la siguiente palabra.

## Opciones de una partida

- **Categorías**: animales, comidas, lugares, deportes, tecnología, música, objetos y otros, más palabras propias (hasta 200).
- **Impostores**: un mínimo y un máximo por ronda; la cantidad de cada ronda se sortea dentro de ese rango. Hacen falta al menos dos jugadores más que el máximo de impostores.
- **Mostrar la categoría a los impostores**: les da una pista o los deja a ciegas.
- **Partida pública**: aparece en la pantalla de inicio hasta que empieza la primera ronda.
- **Quién expulsa**: solo el host, o cualquier jugador. En una partida pública siempre es solo el host.

Reglas que conviene conocer:

- Una sala admite hasta 30 jugadores, y los nombres no se repiten dentro de ella.
- Un jugador está en una sola partida a la vez: unirse a otra lo saca de la anterior.
- Las palabras salen de un mazo mezclado, así que una se repite recién cuando ya salieron todas las demás.
- El orden de los turnos se sortea en la primera ronda y rota en las siguientes.
- Si el host se va, el rol pasa al siguiente jugador.
- Una partida se borra sola después de una hora sin actividad.

## Desarrollo local

Requiere Node 20.9 o superior.

```bash
npm install
npm run dev      # servidor de desarrollo
npm test         # tests de lib/
npm run lint
npm run build    # build de producción
npm start        # sirve el build
```

Sin configurar nada, la app guarda las partidas en la memoria del proceso (se pierden al reiniciar) y las pantallas se actualizan consultando al servidor cada pocos segundos. Para usar Redis o Pusher, copiá `.env.example` a `.env.local` y completá:

| Variable | Para qué |
|---|---|
| `REDIS_URL` | Redis donde se guardan las partidas. Obligatoria en producción en Vercel. |
| `PUSHER_APP_ID`, `PUSHER_KEY`, `PUSHER_SECRET` | Credenciales de Pusher para el servidor. |
| `NEXT_PUBLIC_PUSHER_KEY`, `NEXT_PUBLIC_PUSHER_CLUSTER` | Clave y cluster de Pusher para el navegador. |
| `ADD_RANDOM_PLAYERS` | En `true`, cada partida nueva arranca con 3 jugadores de prueba. Solo para desarrollo. |

Ojo: con `REDIS_URL` en `.env.local`, `npm run dev` escribe en ese Redis. `npm test` no lee `.env.local` y usa siempre la memoria.

## Tests

`npm test` corre los tests de `tests/` con `node:test` a través de `tsx`. Cubren `lib/`: las reglas del juego, los permisos de cada operación, las escrituras concurrentes, las sesiones, la validación de datos y el límite de pedidos. No necesitan servicios externos. No hay tests de interfaz.

## Arquitectura

Next.js 16 (App Router) con React 19 y MUI. El detalle está en [CLAUDE.md](CLAUDE.md); en resumen:

- **Identidad**: cada navegador recibe una sesión en una cookie HttpOnly. El id que ven los demás jugadores es un hash de esa sesión, así que conocerlo no permite actuar en nombre de otro. Las rutas toman al jugador de la cookie, nunca del cuerpo del pedido.
- **Estado**: el servidor nunca envía la partida guardada. Cada jugador recibe una vista sin la palabra de los demás, sin la lista de impostores y sin el mazo.
- **Almacenamiento** (`lib/kv.ts`): Redis si hay `REDIS_URL`; si no, memoria. Cada cambio de una partida es un compare-and-set que se reintenta cuando otro pedido llegó antes, para que dos acciones simultáneas no se pisen.
- **Tiempo real**: Pusher avisa que la partida cambió y cada cliente vuelve a pedir su vista del estado. Además, la pantalla de juego consulta sola al volver a la pestaña, al recuperar la red y cada 15 segundos (cada 3 si Pusher no está configurado), así que un aviso perdido no deja a nadie desactualizado.
- **PWA**: se puede instalar en el teléfono; `public/sw.js` va primero a la red y guarda una copia de las páginas y archivos para cuando no hay conexión. Los pedidos a la API nunca pasan por esa caché.

## Deploy en Vercel

1. Crear el proyecto en Vercel apuntando al repositorio. Next.js se detecta solo.
2. Conectar un Redis y definir `REDIS_URL` para el entorno de producción. La integración Upstash for Redis del Marketplace de Vercel la define sola. El Redis tiene que aceptar scripts Lua (`EVAL`). Sin `REDIS_URL`, en producción la app responde 503 en lugar de usar memoria, porque las instancias serverless no la comparten.
3. Opcional: cargar las cinco variables de Pusher. Sin ellas el juego funciona igual, consultando al servidor cada 3 segundos.

Un deploy que cambie el formato de las partidas guardadas corta las que estén en curso; se borran solas dentro de la hora.
