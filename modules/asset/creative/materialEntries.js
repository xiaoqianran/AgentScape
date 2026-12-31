// CC0 Poly Haven source maps; API size and MD5 verified before ingestion.
export const creativeMaterialEntries = [
  {
    "id": "poly-haven/rock-wall-08",
    "kind": "asset",
    "resourceType": "material",
    "version": "1.0.0",
    "label": "风化石墙 · Weathered Stone Wall 08",
    "description": "Tileable, weathered gray fortress stone PBR: uneven chiseled faces, deep joints and subtle moss.",
    "tags": [
      "pbr",
      "material",
      "stone",
      "wall",
      "tileable",
      "architecture",
      "石材",
      "石墙",
      "风化",
      "建筑"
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
      "module": "agentscape3d-engine",
      "function": "loadCreativeMaterial",
      "example": "await loadCreativeMaterial('poly-haven/rock-wall-08'); or buildCreativeAsset(generatorId, params, {materialId:'poly-haven/rock-wall-08'})",
      "notes": "Repeat in world-scale UVs; baseColor is sRGB; normalGL and roughness are linear. Visual-only texture set, not a GLB or a collider."
    }
  },
  {
    "id": "poly-haven/wood-planks-grey",
    "kind": "asset",
    "resourceType": "material",
    "version": "1.0.0",
    "label": "灰色风化木板 · Grey weathered timber",
    "description": "Muted grey weathered wooden planks for facades, boardwalks and fences.",
    "tags": [
      "pbr",
      "material",
      "tileable",
      "wood",
      "outdoor",
      "plank",
      "weathered",
      "facade",
      "木材",
      "风化木",
      "木板",
      "栈道",
      "围栏"
    ],
    "source": {
      "url": "https://polyhaven.com/a/wood_planks_grey",
      "license": "CC0-1.0",
      "author": "Rob Tuytel",
      "licenseUrl": "https://polyhaven.com/license",
      "filesApi": "https://api.polyhaven.com/files/wood_planks_grey",
      "infoApi": "https://api.polyhaven.com/info/wood_planks_grey"
    },
    "worldSizeMeters": [
      1.5,
      1.5
    ],
    "resource": {
      "format": "pbr-jpeg",
      "maps": {
        "baseColor": {
          "url": "/assets/creative/wood-planks-grey-1k/baseColor.jpg",
          "bytes": 228279,
          "sha256": "d758be23e8fe7bfbd73bc4ab257cfd59406e1835f6557c12a67cd4fdb15de0d8",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/wood_planks_grey/wood_planks_grey_diff_1k.jpg",
          "sourceMd5": "f2b4a70fed329c13850917c5f2d1498c"
        },
        "normalGL": {
          "url": "/assets/creative/wood-planks-grey-1k/normalGL.jpg",
          "bytes": 157419,
          "sha256": "5e570e57d688b016b217b9e8e0592f9a8b3364406e22bf6cd775da990452bdb6",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/wood_planks_grey/wood_planks_grey_nor_gl_1k.jpg",
          "sourceMd5": "fe633ea606ac22b732d4204a7fa52b03"
        },
        "roughness": {
          "url": "/assets/creative/wood-planks-grey-1k/roughness.jpg",
          "bytes": 186804,
          "sha256": "ef640502cec94bd2b6500e252891a778a7a721be16b5536d4efc9fe4d99b12aa",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/wood_planks_grey/wood_planks_grey_rough_1k.jpg",
          "sourceMd5": "eb620bf4c075153d9272de00f1bf7633"
        }
      }
    },
    "usage": {
      "module": "agentscape3d-engine",
      "function": "loadCreativeMaterial",
      "example": "await loadCreativeMaterial('poly-haven/wood-planks-grey'); or buildCreativeAsset(generatorId, params, {materialId:'poly-haven/wood-planks-grey'})",
      "notes": "Repeat in world-scale UVs; baseColor is sRGB; normalGL and roughness are linear. Visual-only texture set; not a GLB or a collider."
    }
  },
  {
    "id": "poly-haven/gravel-ground-01",
    "kind": "asset",
    "resourceType": "material",
    "version": "1.0.0",
    "label": "自然砂砾地面 · Gravel garden path",
    "description": "Natural gravel ground for paths, courtyards and terrain surfaces.",
    "tags": [
      "pbr",
      "material",
      "tileable",
      "gravel",
      "ground",
      "terrain",
      "outdoor",
      "path",
      "地面",
      "砂砾",
      "碎石",
      "路径",
      "庭院"
    ],
    "source": {
      "url": "https://polyhaven.com/a/gravel_ground_01",
      "license": "CC0-1.0",
      "author": "Rob Tuytel",
      "licenseUrl": "https://polyhaven.com/license",
      "filesApi": "https://api.polyhaven.com/files/gravel_ground_01",
      "infoApi": "https://api.polyhaven.com/info/gravel_ground_01"
    },
    "worldSizeMeters": [
      3,
      3
    ],
    "resource": {
      "format": "pbr-jpeg",
      "maps": {
        "baseColor": {
          "url": "/assets/creative/gravel-ground-01-1k/baseColor.jpg",
          "bytes": 954257,
          "sha256": "c3a12b0e3a9399913158dd5cfa1d67ede066970acd1f99e5b89969ac13f89089",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/gravel_ground_01/gravel_ground_01_diff_1k.jpg",
          "sourceMd5": "ee99ef89fb50cfeb198db369bb7151f0"
        },
        "normalGL": {
          "url": "/assets/creative/gravel-ground-01-1k/normalGL.jpg",
          "bytes": 1314248,
          "sha256": "3a832b27276d1457031b164147434558bd245469dc27fd1ff6ae075bde0b12b2",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/gravel_ground_01/gravel_ground_01_nor_gl_1k.jpg",
          "sourceMd5": "8a54072ce38665da29081d57dc10cb69"
        },
        "roughness": {
          "url": "/assets/creative/gravel-ground-01-1k/roughness.jpg",
          "bytes": 379669,
          "sha256": "49030879da62c9fe5def030e33be2262c8b68c7c50cd189c4bab0f16c229e410",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/gravel_ground_01/gravel_ground_01_rough_1k.jpg",
          "sourceMd5": "65bfe11a3fa71c9ac3f07ca09a4dbd88"
        }
      }
    },
    "usage": {
      "module": "agentscape3d-engine",
      "function": "loadCreativeMaterial",
      "example": "await loadCreativeMaterial('poly-haven/gravel-ground-01'); or buildCreativeAsset(generatorId, params, {materialId:'poly-haven/gravel-ground-01'})",
      "notes": "Repeat in world-scale UVs; baseColor is sRGB; normalGL and roughness are linear. Visual-only texture set; not a GLB or a collider."
    }
  },
  {
    "id": "poly-haven/plastered-wall-03",
    "kind": "asset",
    "resourceType": "material",
    "version": "1.0.0",
    "label": "浅色老灰泥墙 · Aged plaster wall",
    "description": "Weathered, light-toned plaster wall for masonry and garden buildings.",
    "tags": [
      "pbr",
      "material",
      "tileable",
      "plaster",
      "wall",
      "masonry",
      "weathered",
      "architecture",
      "outdoor",
      "灰泥",
      "墙面",
      "石材",
      "庭院",
      "建筑"
    ],
    "source": {
      "url": "https://polyhaven.com/a/plastered_wall_03",
      "license": "CC0-1.0",
      "author": "Rob Tuytel",
      "licenseUrl": "https://polyhaven.com/license",
      "filesApi": "https://api.polyhaven.com/files/plastered_wall_03",
      "infoApi": "https://api.polyhaven.com/info/plastered_wall_03"
    },
    "worldSizeMeters": [
      4,
      4
    ],
    "resource": {
      "format": "pbr-jpeg",
      "maps": {
        "baseColor": {
          "url": "/assets/creative/plastered-wall-03-1k/baseColor.jpg",
          "bytes": 555233,
          "sha256": "3d60687bae1d9cd2c14a46c4b2673e0fe753cf4b5eb82c22cc399271e16d8d5b",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/plastered_wall_03/plastered_wall_03_diff_1k.jpg",
          "sourceMd5": "0113b3562589857b4eb11400b228b8d5"
        },
        "normalGL": {
          "url": "/assets/creative/plastered-wall-03-1k/normalGL.jpg",
          "bytes": 530434,
          "sha256": "c913b9c5f04e499b11f5f5a0214c0a388038f850ccf1084ca84087e1c59dd304",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/plastered_wall_03/plastered_wall_03_nor_gl_1k.jpg",
          "sourceMd5": "741679fed0b19fc4ae3d76eeb14ebde2"
        },
        "roughness": {
          "url": "/assets/creative/plastered-wall-03-1k/roughness.jpg",
          "bytes": 301836,
          "sha256": "0f005efa43089f10d40cc0f96c6739beb8d1d5813ddb1acb51a0fdda75ee62ba",
          "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/plastered_wall_03/plastered_wall_03_rough_1k.jpg",
          "sourceMd5": "e1fa4ca9db73976014f36bf26ef5719f"
        }
      }
    },
    "usage": {
      "module": "agentscape3d-engine",
      "function": "loadCreativeMaterial",
      "example": "await loadCreativeMaterial('poly-haven/plastered-wall-03'); or buildCreativeAsset(generatorId, params, {materialId:'poly-haven/plastered-wall-03'})",
      "notes": "Repeat in world-scale UVs; baseColor is sRGB; normalGL and roughness are linear. Visual-only texture set; not a GLB or a collider."
    }
  }
];
