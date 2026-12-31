// CC0 Poly Haven source maps; API size and MD5 verified before ingestion.
export const creativeMaterialEntries = [
  {
    "id": "poly-haven/rock-wall-08",
    "kind": "asset",
    "resourceType": "material",
    "version": "1.0.0",
    "label": "Weathered Stone Wall 08",
    "description": "Tileable, weathered gray fortress stone PBR: uneven chiseled faces, deep joints and subtle moss.",
    "tags": [
      "pbr",
      "material",
      "stone",
      "wall",
      "tileable",
      "architecture"
    ],
    "source": {
      "url": "https://polyhaven.com/a/rock_wall_08",
      "license": "CC0-1.0",
      "author": "Amal Kumar",
      "licenseUrl": "https://polyhaven.com/license",
      "filesApi": "https://api.polyhaven.com/files/rock_wall_08",
      "infoApi": "https://api.polyhaven.com/info/rock_wall_08"
    },
    "worldSizeMeters": [
      1.8,
      1.8
    ],
    "resource": {
      "format": "pbr-jpeg",
      "maps": {
        "baseColor": {
          "url": "/assets/creative/rock-wall-08-1k/baseColor.jpg",
          "bytes": 768570,
          "sha256": "9cd907e8d8ce9317bc51a840a9e87b547fdf768aa61f5288aaee0f6fbcaac2ac",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rock_wall_08/rock_wall_08_diff_1k.jpg",
          "sourceMd5": "d75a5bea1a06474902c3af8cbfd5960b"
        },
        "normalGL": {
          "url": "/assets/creative/rock-wall-08-1k/normalGL.jpg",
          "bytes": 1236281,
          "sha256": "862f7ed95069bc629d63d0dc18c6c2ad7a96c7c9534b7629e9e90e3896793168",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rock_wall_08/rock_wall_08_nor_gl_1k.jpg",
          "sourceMd5": "9c969040b794c63238577cf770001d8d"
        },
        "roughness": {
          "url": "/assets/creative/rock-wall-08-1k/roughness.jpg",
          "bytes": 435510,
          "sha256": "8f8a1a0fe766fa72f0c8a40443bfa6260a626655137e2be224771c82d4f826d2",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/rock_wall_08/rock_wall_08_rough_1k.jpg",
          "sourceMd5": "73692fe27411ae16688f7db7e0dc3281"
        }
      }
    },
    "usage": {
      "module":"agentscape3d-engine", "function":"loadCreativeMaterial", "example":"await loadCreativeMaterial('poly-haven/rock-wall-08'); or buildCreativeAsset(generatorId, params, {materialId:'poly-haven/rock-wall-08'})",
      "notes": "Repeat in world-scale UVs; baseColor is sRGB; normalGL and roughness are linear. Visual-only texture set, not a GLB or a collider."
    }
  }
];
