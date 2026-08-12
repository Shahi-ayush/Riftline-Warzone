# Apex Arena

Build a complete, production-ready browser-based multiplayer first-person shooter game from scratch. This is a single-attempt implementation, so do not create a superficial demo, static UI, fake multiplayer, or partially connected prototype. Build the actual playable game and connect all systems together properly. The game should be an original FPS inspired by the fast-paced browser FPS genre, but it must NOT copy Deadshot.io's proprietary source code, branding, logo, artwork, maps, sounds, characters, UI assets, or exact visual design. Create an original game identity, original map, original UI, original visual style, and original placeholder/game assets.

The final result must be a real browser FPS that can be played with keyboard and mouse and supports real-time multiplayer through an actual authoritative game server.

==================================================

CORE GAME

=========

Create a fast-paced but controlled browser FPS with:

* First-person camera

* WebGL 3D environment

* WASD movement

* Mouse aiming

* Sprint

* Crouch

* Jump

* Shooting

* Reloading

* Multiple weapons

* Weapon switching

* ADS/aiming

* Weapon recoil

* Camera recoil

* Weapon sway

* Weapon bob

* Hit detection

* Health

* Damage

* Death

* Respawn

* Kill feed

* Leaderboard

* Match timer

* Score system

* Team Deathmatch

* Free For All

* Multiplayer rooms

* Lobby

* Room codes

* Up to 10 players

* Maximum 5 players per Team Deathmatch team

* Real-time server-authoritative multiplayer

* Reconnection handling

* Settings

* Fullscreen

* Performance optimization

* Proper deployment configuration

The game must feel like a real competitive browser FPS, not a dashboard surrounding a canvas.

==================================================

TECHNOLOGY

==========

Use:

Frontend:

* React

* TypeScript

* Vite

* Tailwind CSS

* Three.js or React Three Fiber

* WebGL

* Pointer Lock API

Backend:

* Node.js

* TypeScript

* WebSocket or Socket.IO

* Server-authoritative game loop

* Real-time room management

Use npm and Node.js.

DO NOT depend on Bun.

Do not require:

bun run server

or any Bun-specific command.

The project must work with standard Node.js and npm.

==================================================

PROJECT ARCHITECTURE

====================

Use a clean architecture such as:

/client

/server

/shared

/components

/game

/weapons

/maps

/network

/ui

/hooks

/utils

Use shared TypeScript types/interfaces between client and server.

Separate high-frequency game logic from React UI.

Do NOT use React state for every animation frame.

Do NOT call React setState every frame for:

* player position

* camera position

* mouse movement

* weapon position

* remote player interpolation

Use Three.js objects, refs, requestAnimationFrame, and game-engine state for high-frequency operations.

React should primarily control menus, HUD, settings, lobby and other UI.

==================================================

REAL MULTIPLAYER SERVER

=======================

The multiplayer game MUST use a real server.

Do not fake multiplayer with frontend-only state.

The server must be authoritative for:

* player positions

* player rotations where appropriate

* team assignment

* health

* damage

* kills

* deaths

* scores

* ammunition

* weapon state

* fire rate

* reload state

* match state

* room state

* respawn

* match timer

The client sends player intentions/actions to the server.

The server validates them.

The server determines the authoritative outcome.

==================================================

SERVER STARTUP

==============

The project must not require manually starting a Bun server.

Use Node.js/npm.

Create root-level scripts such as:

npm run dev

npm run build

npm run start

npm run server

npm run server:dev

The preferred development workflow should be:

npm install

then:

npm run dev

This should start the frontend and multiplayer server automatically where possible.

If frontend and backend require separate processes, use a package such as concurrently so that:

npm run dev

starts both automatically.

The developer should NOT have to open two terminals and manually start the game server.

Do not require:

bun

bunx

manual server execution

unknown global dependencies

unless absolutely unavoidable.

For production:

npm run build

then:

npm start

should use the appropriate production server architecture.

==================================================

ENVIRONMENT VARIABLES

=====================

Create:

.env.example

Include variables such as:

VITE_GAME_SERVER_URL=

GAME_SERVER_PORT=

VITE_SUPABASE_URL=

VITE_SUPABASE_ANON_KEY=

Do not hardcode localhost URLs.

Development should use the development WebSocket server.

Production should use the production WebSocket server.

Support:

ws://

and:

wss://

Use WSS for HTTPS production deployments.

Never expose server secrets through VITE environment variables.

==================================================

ROOM SYSTEM

===========

Create a real server-side room manager.

A room should contain:

roomId

hostId

gameMode

map

players

teams

matchState

score

timer

settings

Supported room actions:

CREATE_ROOM

JOIN_ROOM

LEAVE_ROOM

PLAYER_READY

START_MATCH

The server must be the source of truth.

==================================================

CREATE ROOM

===========

Create a working:

CREATE ROOM

button.

When clicked:

1. Client sends CREATE_ROOM to server.

2. Server creates a unique room.

3. Server generates a short room code.

4. Server assigns the creator as host.

5. Server returns the room information.

6. Client enters the lobby.

Example room codes:

A7K92

X4P8M

Q8R2K

Room codes should:

* be uppercase

* be easy to type

* avoid confusing characters

* be unique among active rooms

Display:

ROOM CODE

A7K92

Add:

COPY CODE

button.

==================================================

JOIN ROOM

=========

Create a working:

JOIN ROOM

flow.

Player enters room code.

Client sends:

JOIN_ROOM

to server.

Server validates:

* room exists

* room is not full

* match has not started

* code is valid

If successful:

player joins the room.

All clients in the room receive the updated lobby state.

If unsuccessful, show a real error:

ROOM NOT FOUND

ROOM IS FULL

MATCH ALREADY STARTED

INVALID ROOM CODE

SERVER UNAVAILABLE

Never silently fail.

==================================================

LOBBY

=====

Lobby must synchronize in real time.

If Player A creates a room:

Player A sees:

1 PLAYER

If Player B joins:

Player A immediately sees:

2 PLAYERS

Player B sees:

2 PLAYERS

If Player C leaves:

both clients immediately receive:

2 PLAYERS

Do not require refreshing.

For Team Deathmatch display:

TEAM A

Player 1

Player 2

Player 3

Player 4

Player 5

TEAM B

Player 1

Player 2

Player 3

Player 4

Player 5

Maximum 5 players per team.

For Free For All display all players individually.

==================================================

TEAM BALANCING

==============

For Team Deathmatch, the server automatically balances teams.

Examples:

1 player:

1 vs 0

2 players:

1 vs 1

3 players:

2 vs 1

4 players:

2 vs 2

5 players:

3 vs 2

6 players:

3 vs 3

8 players:

4 vs 4

10 players:

5 vs 5

Never allow 6 vs 4 when a balanced assignment is possible.

The server controls team assignment.

==================================================

GAME MODES

==========

Support:

TEAM DEATHMATCH

and:

FREE FOR ALL

==================================================

TEAM DEATHMATCH

===============

Rules:

* Maximum 10 players

* Maximum 5 per team

* Team A vs Team B

* Friendly fire OFF by default

* Team kills contribute to team score

* Players respawn

* Highest score wins

* Optional kill limit

* Match timer

==================================================

FREE FOR ALL

============

Rules:

* Maximum 10 players

* No teams

* Everyone is hostile

* Individual score

* Individual kills/deaths

* Players respawn

* Highest score wins

==================================================

START MATCH

===========

Only the host can start the match.

START MATCH must:

1. Validate room

2. Validate minimum player requirement

3. Lock room

4. Assign teams if needed

5. Initialize scores

6. Initialize match timer

7. Load map

8. Spawn players

9. Synchronize match state

10. Start countdown

Countdown:

3

2

1

GO!

All clients must start the same match from the same server event.

Do not allow clients to independently start their own match.

==================================================

DEVELOPMENT TEST MODE

=====================

During development allow the host to start with as few as 1 or 2 players.

This is necessary to test multiplayer without 10 real people.

Create a development setting:

MINIMUM PLAYERS

Production can later use a larger minimum.

==================================================

PLAYER MOVEMENT

===============

Create smooth FPS movement.

Controls:

W = forward

A = left

S = backward

D = right

SHIFT = sprint

SPACE = jump

CTRL = crouch

The current desired movement should be slightly slower than an overly fast arcade FPS.

Use a controlled movement speed.

Suggested relative speeds:

Walking = 100%

Sprint = approximately 125–135%

Crouch = approximately 55–65%

Do not make the player extremely fast.

==================================================

MOVEMENT FEEL

=============

Implement:

* acceleration

* deceleration

* gravity

* jump

* crouch

* sprint

* ground detection

* collision

* slope handling

* moderate air control

The player should not instantly reach maximum speed.

When releasing movement:

smoothly decelerate.

Do not create excessive sliding.

==================================================

AIR MOVEMENT

============

Reduce air control compared with ground movement.

Players should be able to slightly adjust direction in the air but should not be able to make unrealistic sharp turns.

==================================================

SPRINT

======

Sprint should feel moderately faster than walking.

While sprinting:

* weapon lowers

* FOV increases slightly

* movement speed increases moderately

* ADS is disabled

* weapon bob increases slightly

Do not make sprint so fast that enemies become extremely difficult to track.

==================================================

PLAYER COLLISION

================

Players must not:

* walk through walls

* fall through the map

* become stuck

* walk through solid structures

* leave the playable area

Use optimized collision volumes.

==================================================

FPS CAMERA

==========

Use a proper first-person camera.

Features:

* Pointer Lock API

* smooth mouse look

* sensitivity setting

* vertical camera limits

* FOV setting

* ADS FOV

* camera recoil

* subtle movement effects

Default FOV:

approximately 90 degrees.

==================================================

FIRST-PERSON WEAPON VIEWMODEL

=============================

Create a proper FPS viewmodel.

The local player should NOT see their own full third-person body directly in front of the camera.

The local player should see:

* weapon

* hands if appropriate

The weapon should appear in the lower-right/lower-center portion of the screen.

Other players should see a separate third-person weapon representation.

Never render the local third-person weapon directly in front of the camera.

==================================================

WEAPON VIEWMODEL

================

Create a dedicated WeaponViewModel system.

Each weapon needs:

* hip position

* ADS position

* hip rotation

* ADS rotation

* scale

* recoil

* sway

* bob

* recoil recovery

* ADS FOV

* fire animation

* reload animation

* switch animation

The system must be data-driven.

==================================================

WEAPONS

=======

Include at least:

1. Assault Rifle

2. SMG

3. Shotgun

4. Sniper Rifle

5. Pistol

Each weapon should have configurable:

* damage

* fire rate

* magazine size

* reserve ammo

* reload time

* range

* spread

* recoil

* recoil recovery

* horizontal recoil

* vertical recoil

* movement speed

* headshot multiplier

* ADS behavior

* weapon switch time

==================================================

WEAPON SWITCHING

================

Controls:

1 = Assault Rifle

2 = SMG

3 = Shotgun

4 = Sniper

5 = Pistol

Mouse wheel cycles weapons.

Switch animation:

1. Lower current weapon.

2. Short delay.

3. Hide current weapon.

4. Equip new weapon.

5. Raise new weapon.

Do not allow shooting during switching.

Do not allow weapon switching while dead.

After respawn equip the default weapon.

==================================================

SHOOTING

========

Left click:

FIRE

Right click:

ADS

R:

RELOAD

Shooting must feel responsive.

Implement:

* muzzle flash

* shooting sound

* recoil

* camera kick

* hit marker

* impact effect

* weapon animation

* shell/effect where appropriate

Server validates:

* player alive

* weapon equipped

* ammunition

* fire rate

* reload state

* weapon validity

Never trust client damage or fire rate.

==================================================

WEAPON RECOIL

=============

Recoil is REQUIRED.

Every weapon must have meaningful recoil.

Recoil affects:

1. Weapon viewmodel

2. Camera aim

Do not make recoil simply rotate the permanent player rotation.

Use a separate recoil offset.

Conceptually:

Mouse Aim

+

Recoil Offset

=============

Final Camera Orientation

When firing:

* weapon kicks upward

* camera moves slightly upward

* small horizontal deviation

* weapon kicks backward where appropriate

* recoil accumulates during automatic fire

* recoil smoothly recovers after firing

Create:

recoil:

{

vertical,

horizontal,

kickback,

recoverySpeed

}

Weapon-specific values:

ASSAULT RIFLE:

moderate vertical recoil

small horizontal recoil

SMG:

moderate/high vertical recoil

more horizontal movement

SHOTGUN:

strong single-shot kick

SNIPER:

strong single-shot kick

visual weapon kickback

PISTOL:

moderate single-shot recoil

Do not make recoil uncontrollable.

==================================================

ADS RECOIL

==========

While ADS, reduce recoil.

Hip fire:

100%

ADS:

approximately 65–75%

The exact value can be tuned.

ADS must still have recoil.

==================================================

RECOIL RECOVERY

===============

When the player stops firing:

recoil should smoothly recover.

Do not instantly snap back.

Do not permanently move the camera upward.

The player must retain normal mouse control throughout recoil recovery.

==================================================

AIMING / ADS

============

Right click activates ADS.

While ADS:

* weapon moves toward aiming position

* FOV decreases moderately

* movement speed reduces slightly

* weapon sway decreases

* accuracy improves

* recoil decreases

* transition is smooth

Normal FOV:

approximately 90

Normal ADS:

approximately 75–80

Do not zoom excessively.

Sniper weapons may use additional zoom.

==================================================

IMPORTANT ADS VISIBILITY

========================

The weapon/scope MUST NOT block enemies.

This is a critical requirement.

The weapon should occupy approximately the lower 20–30% of the screen.

The center of the screen must remain clear.

Do not place a huge weapon model directly in front of the camera.

The enemy must remain visible around the center aiming area.

Do not allow:

* scope body

* receiver

* magazine

* hands

to cover the target.

==================================================

SNIPER SCOPE

============

Do not render a giant physical 3D scope directly in front of the camera.

Instead use a clean scope overlay:

* circular scope

* thin border

* transparent/clear center

* minimal obstruction

* simple reticle

The actual shooting direction must still originate from the camera center.

The scope should help aiming, not hide the target.

==================================================

ADS ALIGNMENT

=============

The visual sight must align with the actual shooting direction.

These must match:

# camera center

# crosshair

# weapon sight

shooting ray

Test directly against an enemy.

If aiming at the enemy center and firing without recoil/spread interference, the shot should originate correctly.

==================================================

ADS WEAPON SCALE

================

Do not make the weapon huge during ADS.

Use weapon-specific ADS configurations.

Assault Rifle:

moderate

SMG:

small/moderate

Shotgun:

moderate

Sniper:

scope overlay

Pistol:

small

==================================================

CROSSHAIR

=========

Create a centered FPS crosshair.

Default:

*

Crosshair should:

* expand slightly while moving

* expand while firing

* become smaller while ADS

* show hit feedback

* remain centered

When ADS, use a minimal reticle or hide the normal crosshair.

The actual shooting direction must always match the center aim.

==================================================

HEALTH AND DAMAGE

=================

Default health:

100 HP

Server determines damage.

Support:

* body damage

* headshot multiplier

* death

* kill attribution

* respawn

Client cannot decide another player's death.

==================================================

AMMUNITION

==========

HUD:

MAGAZINE / RESERVE

Example:

30 / 120

During reload:

RELOADING...

Do not allow shooting during reload.

Do not allow reload if no reserve ammunition exists.

Maintain appropriate ammunition state per weapon.

==================================================

RESPAWN

=======

After death:

show:

ELIMINATED

RESPAWNING IN 3

2

1

Then:

* reset health

* select valid spawn

* restore ammunition

* equip default weapon

* restore controls

==================================================

SPAWN SYSTEM

============

Create multiple spawn points.

Team Deathmatch:

Team A spawn points

Team B spawn points

FFA:

all spawn points available

Choose spawn based on:

* enemy distance

* enemy line of sight

* recent deaths

* occupied spawn

* safe positioning

Avoid spawning directly beside enemies.

==================================================

MAP

===

Create an original compact FPS arena.

Include:

* central combat area

* side routes

* elevated platforms

* cover

* crates

* ramps

* structures

* long sightlines

* close-range areas

* multiple paths

* team spawn zones

Do NOT recreate any copyrighted map.

==================================================

VISUAL STYLE

============

The game must NOT be excessively dark.

Use a brighter modern competitive FPS style.

Color direction:

* light neutral environment

* soft gray

* off-white

* muted blue

* teal

* subtle green accents

Avoid:

* almost-black UI

* extremely dark environments

* excessive black panels

* neon cyberpunk style

* overly saturated colors

The game should feel:

MODERN

CLEAN

BRIGHT

COMPETITIVE

POLISHED

==================================================

MAP LIGHTING

============

Use:

* brighter ambient lighting

* soft directional light

* readable shadows

* clear player silhouettes

* good contrast

Players must be easy to see.

Do not make enemies blend into the map.

==================================================

HUD

===

Display:

Top:

TEAM SCORE

MATCH TIMER

Bottom-left:

HEALTH

Bottom-center/right:

WEAPON

AMMO

Center:

CROSSHAIR

Upper-right:

KILL FEED

Optional:

PING

==================================================

KILL FEED

=========

Display:

PlayerA eliminated PlayerB

Include weapon indicator where appropriate.

Keep it small and unobtrusive.

==================================================

LEADERBOARD

===========

TAB opens scoreboard.

Team Deathmatch:

TEAM A

Player

Kills

Deaths

Score

TEAM B

Player

Kills

Deaths

Score

FFA:

Player

Kills

Deaths

Score

Server-authoritative scores.

==================================================

MATCH RULES

===========

Default:

10-minute match

Kill limit:

50

Team Deathmatch:

first team to kill limit wins.

FFA:

first player to kill limit wins.

If timer ends:

highest score wins.

==================================================

PAUSE

=====

ESC opens:

RESUME

SETTINGS

HOW TO PLAY

LEAVE MATCH

Confirm leaving:

LEAVE MATCH?

YES

NO

==================================================

SETTINGS

========

Functional settings:

* Mouse sensitivity

* FOV

* Master volume

* Effects volume

* Music volume

* Graphics quality

* Fullscreen

* Crosshair size

Persist using localStorage.

==================================================

FULLSCREEN

==========

Use browser Fullscreen API.

Button:

FULLSCREEN

==================================================

AUDIO

=====

Create audio manager.

Support:

* weapon firing

* reload

* footsteps

* jump

* landing

* hit marker

* elimination

* countdown

* victory

* defeat

* UI sounds

Do not use copyrighted game audio.

Respect volume settings.

Handle browser autoplay restrictions.

==================================================

FOOTSTEPS

=========

Footsteps depend on:

walking

sprinting

crouching

No footsteps while airborne.

==================================================

MATCH STATES

============

Use:

MENU

LOBBY

COUNTDOWN

PLAYING

DEAD

RESPAWNING

PAUSED

MATCH_END

DISCONNECTED

Prevent invalid state transitions.

==================================================

MATCH END

=========

Display:

VICTORY

or

DEFEAT

Show:

final score

top players

kills

deaths

score

Buttons:

PLAY AGAIN

RETURN TO LOBBY

==================================================

RECONNECTION

============

If connection drops:

show:

RECONNECTING...

Attempt reconnection.

If successful:

restore:

* room

* team

* match state

* player identity

If unsuccessful:

CONNECTION LOST

RETURN TO MENU

==================================================

WEBSOCKET

=========

Handle:

connect

disconnect

reconnect

create room

join room

leave room

player join

player leave

player movement

player rotation

weapon change

shoot

reload

damage

death

respawn

score

match state

Use heartbeat/ping.

Remove stale connections.

==================================================

SERVER TICK

===========

Use a dedicated server game loop.

Do not run game logic through React.

Use a reasonable FPS server tick rate.

Separate:

high-frequency gameplay networking

from:

low-frequency database operations.

==================================================

NETWORK OPTIMIZATION

====================

Do not broadcast unnecessary information.

Use compact network messages.

Interpolate remote players.

Do not render remote movement as jittery.

Do not store high-frequency positions in Supabase.

==================================================

SUPABASE

========

If using Supabase, only use it for persistent data such as:

profiles

statistics

settings

match history

Do not use Supabase as the real-time game loop.

==================================================

SECURITY

========

Never trust client values for:

damage

kills

score

ammo

health

fire rate

team

weapon stats

Server validates all gameplay actions.

Add basic anti-cheat validation:

* fire-rate validation

* impossible movement detection

* invalid weapon validation

* invalid damage validation

* invalid state transitions

==================================================

CORS

====

Configure environment-based CORS.

Development:

localhost frontend → localhost game server

Production:

production frontend → production game server

Do not blindly use wildcard CORS in production.

==================================================

GRAPHICS

========

Quality levels:

LOW

MEDIUM

HIGH

LOW:

reduced shadows

reduced particles

lower render scale

MEDIUM:

balanced

HIGH:

better shadows

higher effects

higher quality

Do not break gameplay when switching quality.

==================================================

PERFORMANCE

===========

Optimize for modern desktop browsers.

Use:

* low-poly geometry

* efficient textures

* object pooling

* limited particles

* interpolation

* frustum culling

* efficient WebSocket messages

* minimal React re-renders

Target smooth gameplay.

==================================================

DEVELOPER DEBUG MODE

====================

Add optional debug mode showing:

FPS

PING

PLAYERS

SERVER TICK

NETWORK STATUS

Do not show in normal gameplay.

==================================================

SERVER LOGGING

==============

During development provide useful logs:

[SERVER] Started on port XXXX

[ROOM] Created XXXXX

[ROOM] Player joined XXXXX

[ROOM] Player left XXXXX

[MATCH] Started XXXXX

[MATCH] Ended XXXXX

[PLAYER] Connected

[PLAYER] Disconnected

Do not log player positions every frame.

==================================================

ERROR HANDLING

==============

Handle:

* server unavailable

* WebSocket failure

* invalid room

* room full

* match started

* player disconnect

* reconnect failure

* map loading failure

* asset loading failure

Never allow the game to crash because a multiplayer connection failed.

==================================================

LOADING

=======

Before match:

LOADING MAP...

Load:

* map

* textures

* weapons

* sounds

Do not spawn players until necessary assets are ready.

==================================================

MOBILE

======

Desktop keyboard and mouse is the primary platform.

On mobile display:

"Desktop keyboard and mouse recommended for the best experience."

Do not create poor touch controls merely to claim mobile support.

==================================================

QUICK PLAY

==========

Add:

QUICK PLAY

It should find an available room or create one.

For development, it can create a room immediately.

Automatically place players into suitable matches.

==================================================

PLAYER PROFILE

==============

Create basic profile:

username

games played

kills

deaths

wins

losses

Optional authentication through Supabase.

Allow guest play if practical.

==================================================

MAP BOUNDARIES

==============

Prevent players from leaving the playable map.

If a player somehow escapes:

return them to a safe spawn.

==================================================

ROOM CLEANUP

============

If a room becomes empty:

destroy it after a short timeout.

Do not leak room state.

==================================================

DEVELOPMENT TEST

================

The final implementation must support this test:

Browser 1:

CREATE ROOM

Browser 2:

JOIN ROOM

Browser 3:

JOIN ROOM

Verify all see the same lobby.

Host starts match.

Verify all players:

* load same map

* appear in same match

* move correctly

* see remote players

* synchronize shooting

* synchronize damage

* synchronize deaths

* synchronize scores

Then test FFA.

==================================================

FINAL ACCEPTANCE TEST

=====================

Before considering the project finished, verify all of the following.

MOVEMENT:

✓ WASD works

✓ mouse look works

✓ movement is not excessively fast

✓ sprint is controlled

✓ crouch works

✓ jump works

✓ acceleration is smooth

✓ deceleration is smooth

✓ air movement is reasonable

WEAPONS:

✓ assault rifle works

✓ SMG works

✓ shotgun works

✓ sniper works

✓ pistol works

✓ switching works

✓ reload works

✓ ammunition works

✓ firing works

RECOIL:

✓ visible weapon recoil

✓ camera recoil

✓ vertical recoil

✓ slight horizontal recoil

✓ automatic recoil accumulation

✓ smooth recoil recovery

✓ ADS recoil reduction

✓ weapon-specific recoil

ADS:

✓ right click works

✓ ADS transition is smooth

✓ FOV changes moderately

✓ weapon moves into ADS position

✓ enemy remains visible

✓ scope does not block enemy

✓ weapon does not cover center

✓ sight aligns with shooting direction

✓ sniper scope is clean

✓ ADS recoil works

MULTIPLAYER:

✓ create room works

✓ room code works

✓ copy room code works

✓ join room works

✓ lobby synchronization works

✓ host works

✓ start match works

✓ team balancing works

✓ Team Deathmatch works

✓ FFA works

✓ 10-player capacity works

✓ 5v5 works

✓ player movement synchronizes

✓ shooting synchronizes

✓ damage synchronizes

✓ deaths synchronize

✓ respawn synchronizes

✓ score synchronizes

SERVER:

✓ Node.js

✓ npm

✓ no Bun dependency

✓ npm run dev works

✓ frontend/server startup is documented

✓ production startup is documented

✓ WebSocket configuration works

✓ WSS production support

✓ CORS configured

✓ environment variables documented

VISUAL:

✓ brighter theme

✓ readable map

✓ readable players

✓ clean HUD

✓ modern UI

✓ no excessive dark panels

✓ no giant ADS weapon

✓ no giant scope blocking enemies

PERFORMANCE:

✓ no React render every frame

✓ smooth camera

✓ smooth weapon movement

✓ smooth remote players

✓ optimized networking

✓ optimized rendering

==================================================

MOST IMPORTANT DEVELOPMENT RULE

===============================

Do not merely create buttons and screens that look like these features exist.

Actually implement them.

Do not simulate multiplayer with fake local players.

Do not use static player counters.

Do not fake room creation.

Do not fake shooting.

Do not fake recoil.

Do not use placeholder buttons for major functionality.

Do not replace the multiplayer server with database polling.

Do not require Bun.

Do not require manually running a special server command every time.

The final project must be an actual playable browser FPS.

If a system fails during implementation, debug and repair the underlying system rather than hiding the error.

Prioritize:

1. Working multiplayer

2. Working FPS movement

3. Working weapons

4. Working recoil

5. Correct ADS

6. Correct room/lobby system

7. Server authority

8. Performance

9. Bright polished visual design

10. Clean maintainable architecture

Build the entire game as one coherent system and make sure every major feature is connected and functional before considering the project complete.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://riftline.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/cd32f4fc-3e0c-49f9-aad2-aa5cb87d54bc).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
