pkgs:
let
  version = "1.5.0";
  release =
    {
      x86_64-linux = {
        name = "linux-x64-baseline";
        sha256 = "95e57eecbe15d4570b0353bad0e9eee33656c8a4e533aee867781adbe2da701d";
      };
      aarch64-linux = {
        name = "linux-aarch64";
        sha256 = "24f0230bcb70747cf48920197a22ba4e057d67636381a3a764b6a77f7062f159";
      };
    }
    .${pkgs.stdenv.hostPlatform.system};
in
pkgs.bun.overrideAttrs {
  inherit version;
  src = pkgs.fetchurl {
    url = "https://github.com/oven-sh/bun/releases/download/bun-v${version}/bun-${release.name}.zip";
    inherit (release) sha256;
  };
}
