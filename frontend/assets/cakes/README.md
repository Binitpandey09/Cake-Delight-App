# Cake images

These images back the ten seed cakes defined in
[`docs/data-model.md`](../../../docs/data-model.md#5-seed-data--the-10-cakes). Each file name is the
kebab-case form of the cake's name and must match the `imageUrl` in the seed data **exactly** —
`/assets/cakes/<kebab-case-name>.jpg`. A mismatch shows as a broken image on the catalog grid.

## Required filenames

| #   | Filename                            | Cake                        | Category   |
| --- | ----------------------------------- | --------------------------- | ---------- |
| 1   | `classic-vanilla-sponge.jpg`        | Classic Vanilla Sponge      | Classic    |
| 2   | `victoria-sponge.jpg`               | Victoria Sponge             | Classic    |
| 3   | `red-velvet-delight.jpg`            | Red Velvet Delight          | Classic    |
| 4   | `double-chocolate-fudge.jpg`        | Double Chocolate Fudge      | Chocolate  |
| 5   | `dark-chocolate-orange.jpg`         | Dark Chocolate Orange       | Chocolate  |
| 6   | `belgian-chocolate-truffle.jpg`     | Belgian Chocolate Truffle   | Chocolate  |
| 7   | `strawberry-swirl-cheesecake.jpg`   | Strawberry Swirl Cheesecake | Cheesecake |
| 8   | `new-york-cheesecake.jpg`           | New York Cheesecake         | Cheesecake |
| 9   | `lemon-blueberry-cupcakes.jpg`      | Lemon Blueberry Cupcakes    | Cupcake    |
| 10  | `salted-caramel-cupcakes.jpg`       | Salted Caramel Cupcakes     | Cupcake    |

## Requirements

- **Format:** JPEG (`.jpg`).
- **Dimensions:** roughly **800 × 600** px. Consistent aspect ratio matters more than exact size — the
  Phase 6 catalog grid crops to a fixed ratio, and mixed ratios make the grid look ragged.
- **File size:** keep each under ~200 kb. They are baked into the frontend image in Phase 7, so every
  extra megabyte is carried by every pull of that image.
- **Locally bundled — never external URLs.** No CDN links, no hotlinked stock photos, no
  `https://images.example.com/...` in the seed data.

## Why images must be local

The application has to render correctly on a machine with **no internet access** — a marking machine,
an offline demo, or a cluster with no egress. An external image URL would leave the catalog full of
broken tiles in exactly the situation where the application is being assessed.

It is also why the web font is self-hosted from [`../fonts/`](../fonts/) rather than linked from
Google Fonts, and why `Cake.imageUrl` is specified as a **relative path** resolved against the
frontend's own origin rather than an absolute URL.

## Adding the images

Drop the ten files into this directory using the exact names above. They are served statically by the
frontend container at `/assets/cakes/<name>.jpg`, which is precisely what `Cake.imageUrl` holds — so
no code needs to change when they are added.

Placeholder images are acceptable during development provided the filenames match.
