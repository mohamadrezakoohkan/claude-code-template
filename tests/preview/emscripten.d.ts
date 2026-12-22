// The types of PGlite name these types of Emscripten, but the package does not bring them. The preview uses nothing of
// them, so they are left empty. Without this file, "npm run typecheck" fails inside PGlite.

declare namespace Emscripten {
  interface FileSystemType {}
}
interface EmscriptenModule {}
declare var FS: object;
