// Deno 未導入のローカルで Edge Functions を1本ずつ tsc 確認するための最小宣言。
// 本番へ貼る各 index.ts には含めない。Deno 実機の型確認の代わりにはならない。
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response> | Response): void;
};
