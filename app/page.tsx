import AccountBook from "./components/account-book";

export default function Home() {
  return (
    <div className="relative flex min-h-full w-full flex-1 flex-col items-center bg-background px-6 pt-14 pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:px-8 sm:pt-24">
      <header className="mb-14 w-full max-w-lg text-center sm:mb-20">
        <h1 className="text-[34px] font-semibold leading-tight tracking-tight text-foreground sm:text-5xl">
          나의 Smart 가계부
        </h1>
        <p className="mx-auto mt-3 max-w-sm text-[17px] leading-relaxed text-muted">
          날짜, 금액, 내용을 입력해 지출을 간단하게 기록하세요.
        </p>
      </header>

      <main className="flex w-full max-w-lg flex-1 justify-center">
        <AccountBook />
      </main>
    </div>
  );
}
