import { Html, Head, Main, NextScript } from "next/document";

export default function Document() {
  return (
    <Html lang="en" className="dark">
      <Head>
        <link rel="icon" type="image/png" href="/favicon.png" />
        <link rel="shortcut icon" href="/favicon.png" />
      </Head>
      <body className="antialiased bg-[#090c0f] text-[#f4f7fa]">
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
