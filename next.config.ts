import type { NextConfig } from "next";

const isGithubPages = process.env.GITHUB_PAGES === "true";
const isNetlify = process.env.NETLIFY === "true";
const repoBasePath = "/our-little-world";

const nextConfig: NextConfig = {
  ...(isGithubPages
    ? {
        output: "export",
        basePath: repoBasePath,
        assetPrefix: `${repoBasePath}/`,
        trailingSlash: true,
      }
    : isNetlify
    ? {
        output: "export",
        trailingSlash: true,
      }
    : {}),
  env: {
    NEXT_PUBLIC_BASE_PATH: isGithubPages ? repoBasePath : "",
  },
  images: {
    unoptimized: isGithubPages || isNetlify,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
};

export default nextConfig;
