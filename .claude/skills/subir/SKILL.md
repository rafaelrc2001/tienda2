---
name: subir
description: Sube los cambios a GitHub de un jalón. Rama si hace falta, commit, push, PR, merge a main y vuelta a main actualizado. Solo cuando el usuario escribe /subir.
disable-model-invocation: true
---

# /subir

El usuario escribió `/subir`: esa es su orden de commit, push, PR y merge. Hazlo todo
de corrido sin pedir confirmación en cada paso. Solo detente en los casos marcados con
**ALTO**. Responde en español.

Si escribió algo después de `/subir` (`$ARGUMENTS`), úsalo como guía del mensaje del commit
y del título del PR.

## 0. Requisitos

- `gh --version` y `gh auth status`. Si `gh` no existe o no hay sesión: **ALTO**. Dile que
  instale con `winget install --id GitHub.cli` y entre con `gh auth login`, y no hagas nada más.
- `git status`. Si no hay cambios ni commits sin subir: **ALTO**, "No hay nada que subir".

## 1. Rama

- Si la rama actual es `main`: crea una rama nueva en kebab-case que describa el cambio
  (estilo de las existentes: `pdv-transferencias-desde-tienda`, `bancos-editar-solo-referencia`).
- Si ya estás en otra rama, úsala. Si esa rama ya tiene un PR mergeado o cerrado
  (`gh pr list --head <rama> --state all`), crea una rama nueva desde ella.

## 2. Commit

- Mira `git diff` y `git status` para saber qué entra. Agrega los archivos por nombre,
  nunca `git add -A` a ciegas.
- **No** incluyas secretos (`.env`, `*.local.json`, credenciales) ni `.claude/settings.local.json`.
  Si alguno aparece modificado, déjalo fuera y avísalo al final.
- Mensaje con el estilo del repo (mira `git log -5`): `feat:` / `fix:` / `refactor:` + resumen
  en minúsculas, sin acentos. En el cuerpo, el porqué en 2 a 6 líneas de máx. 72 columnas.
  Termina con la línea de atribución vigente (`Co-Authored-By: ...`).
- Si un hook falla: **ALTO**, muestra el error. Nunca uses `--no-verify`.

## 3. Push y PR

- `git push -u origin <rama>`.
- Si la rama no tiene PR abierto: `gh pr create --base main` con el título del commit y un
  cuerpo breve (qué cambia y cómo se prueba), con la línea final de atribución vigente.

## 4. Merge

- `gh pr view --json mergeable,mergeStateStatus`. Si hay conflictos o checks fallando:
  **ALTO**. Deja el PR abierto, da el link y explica qué falla. No fuerces nada.
- Si hay checks corriendo, espéralos con `gh pr checks --watch`.
- `gh pr merge --merge --delete-branch`. Es merge commit, como los
  "Merge pull request #N" del historial; nunca squash ni rebase.

## 5. Cierre

- `git checkout main` y `git pull`.
- Reporta en 3 o 4 líneas: rama, número y link del PR, que quedó mergeado y que estás en
  `main` actualizado. Agrega lo que se haya dejado fuera del commit, si hubo algo.
