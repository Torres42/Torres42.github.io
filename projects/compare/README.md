# Compare

Rebuilt from the Compare tab I made for an investment research portal, keeping its layout and look.
Everything in `data.json` is fictional sample data.

`compare.css` is compiled once with Tailwind CSS v3 from `compare.src.css` and `tailwind.config.js`,
so the live site needs no build step. After changing classes in `index.html`, rebuild it:

    npx tailwindcss@3 -c tailwind.config.js -i compare.src.css -o compare.css --minify
