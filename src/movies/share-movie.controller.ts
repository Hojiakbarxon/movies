import { Controller, Get, Param, Res } from '@nestjs/common';
import { type Response } from 'express';
import { MoviesService } from './movies.service';
import { Movie } from './entities/movie.entity';
import { envConfig } from '../utils/env.config';



const escapeHtml = (value: string): string =>
    value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

const shorten = (text: string, max = 200): string => {
    const clean = text.replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

@Controller('share')
export class ShareController {
    constructor(private readonly moviesService: MoviesService) { }

    @Get('movies/:slug')
    async movieSharePage(@Param('slug') slug: string, @Res() res: Response) {
        const frontendUrl = (envConfig.frontEndUrl).replace(/\/$/, '');

        let movie: Movie;
        try {
            movie = (await this.moviesService.findShareData(slug)).data as Movie;
        } catch {
            return res.redirect(302, frontendUrl);
        }

        if (!movie) return res.redirect(302, frontendUrl);

        const appUrl = `${frontendUrl}/movies/${encodeURIComponent(movie.slug)}`;

        const shareUrl = `${frontendUrl}/api/share/movies/${encodeURIComponent(movie.slug)}`;

        const title = movie.release_year ? `${movie.title} (${movie.release_year})` : movie.title;

        const description = shorten(movie.description ?? '') || `Watch ${movie.title} on ReelHouse.`;

        const t = escapeHtml(title);
        const d = escapeHtml(description);
        const app = escapeHtml(appUrl);
        const share = escapeHtml(shareUrl);
        const image = movie.poster_url ? escapeHtml(movie.poster_url) : null;

        const html = this.buildShareHtml(t, d, share, image, app, appUrl);

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.send(html);
    }

    buildShareHtml(t: string, d: string, share: string, image: string | null, app: string, appUrl: string) {
        return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${t} | ReelHouse</title>
  <meta name="robots" content="noindex" />
  <meta name="description" content="${d}" />

  <meta property="og:site_name" content="ReelHouse" />
  <meta property="og:type" content="video.movie" />
  <meta property="og:title" content="${t}" />
  <meta property="og:description" content="${d}" />
  <meta property="og:url" content="${share}" />
  ${image ? `<meta property="og:image" content="${image}" />\n  <meta property="og:image:alt" content="${t} poster" />` : ''}

  <meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />
  <meta name="twitter:title" content="${t}" />
  <meta name="twitter:description" content="${d}" />
  ${image ? `<meta name="twitter:image" content="${image}" />` : ''}

  <meta http-equiv="refresh" content="0;url=${app}" />
</head>
<body>
  <p>Redirecting to <a href="${app}">${t}</a>…</p>
  <script>window.location.replace(${JSON.stringify(appUrl)});</script>
</body>
</html>`;
    }
}