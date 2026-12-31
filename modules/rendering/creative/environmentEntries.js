// CC0 pure-sky HDRI resources. Only trusted local presets; source size/MD5 and HDRLoader decode verified.
export const creativeEnvironmentEntries = [
  {
    "id": "poly-haven/evening-road-01-puresky",
    "kind": "asset",
    "resourceType": "hdri",
    "version": "1.0.0",
    "label": "暮色金光 · Evening Road Pure Sky",
    "description": "Low golden sun, cool-blue sky and scattered clouds for warm, directional outdoor illumination. Pure-sky image excludes surrounding ground context.",
    "tags": [
      "hdri",
      "environment",
      "lighting",
      "环境光",
      "sunset",
      "golden-hour",
      "evening",
      "sky",
      "outdoor",
      "日落",
      "金色时刻",
      "暮色",
      "天空",
      "户外"
    ],
    "source": {
      "url": "https://polyhaven.com/a/evening_road_01_puresky",
      "license": "CC0-1.0",
      "author": "Jarod Guest, Sergej Majboroda",
      "credits": {
        "Jarod Guest": "Sky Edits",
        "Sergej Majboroda": "Original"
      },
      "licenseUrl": "https://polyhaven.com/license",
      "filesApi": "https://api.polyhaven.com/files/evening_road_01_puresky",
      "infoApi": "https://api.polyhaven.com/info/evening_road_01_puresky"
    },
    "preset": "creative-golden-sky",
    "resource": {
      "url": "/assets/creative/evening-road-01-puresky-1k.hdr",
      "bytes": 1309268,
      "sha256": "f5523ccff787d3811eb88b1eba0b6aad12444a4af743710777c9c68ae2e3b81e",
      "format": "hdr",
      "dimensions": [
        1024,
        512
      ],
      "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/evening_road_01_puresky_1k.hdr",
      "sourceMd5": "fc099ad084dd53e4716be9a99b20cd80"
    },
    "usage": {
      "notes": "Local trusted preset only. Use presentation.environment.preset with this entry preset; does not change authoritative world state or simulate weather.",
      "example": "await scene.apply({operations:[{type:'setPresentation',presentation:{...scene.observe().presentation,environment:{preset:'creative-golden-sky',intensity:1}}}]})"
    }
  },
  {
    "id": "poly-haven/kloofendal-misty-morning-puresky",
    "kind": "asset",
    "resourceType": "hdri",
    "version": "1.0.0",
    "label": "薄雾清晨 · Misty Morning Pure Sky",
    "description": "Cool, low-contrast morning sky with diffused illumination and subtle highlights. Pure-sky image excludes surrounding ground context.",
    "tags": [
      "hdri",
      "environment",
      "lighting",
      "环境光",
      "mist",
      "morning",
      "overcast",
      "sky",
      "outdoor",
      "薄雾",
      "清晨",
      "阴天",
      "天空",
      "户外"
    ],
    "source": {
      "url": "https://polyhaven.com/a/kloofendal_misty_morning_puresky",
      "license": "CC0-1.0",
      "author": "Greg Zaal",
      "credits": {
        "Greg Zaal": "All"
      },
      "licenseUrl": "https://polyhaven.com/license",
      "filesApi": "https://api.polyhaven.com/files/kloofendal_misty_morning_puresky",
      "infoApi": "https://api.polyhaven.com/info/kloofendal_misty_morning_puresky"
    },
    "preset": "creative-misty-sky",
    "resource": {
      "url": "/assets/creative/kloofendal-misty-morning-puresky-1k.hdr",
      "bytes": 702293,
      "sha256": "3d5b95033feb1fbbe3881ecbbda5e3732dc0476201b0f16c3d430ad69659cc08",
      "format": "hdr",
      "dimensions": [
        1024,
        512
      ],
      "sourceUrl": "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/kloofendal_misty_morning_puresky_1k.hdr",
      "sourceMd5": "123aa1065716d084bbf31ee50fe8856d"
    },
    "usage": {
      "notes": "Local trusted preset only. Use presentation.environment.preset with this entry preset; does not change authoritative world state or simulate weather.",
      "example": "await scene.apply({operations:[{type:'setPresentation',presentation:{...scene.observe().presentation,environment:{preset:'creative-misty-sky',intensity:1}}}]})"
    }
  }
];
