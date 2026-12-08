import Image from "next/image";

export function AuthLogo() {
  return (
    <div className="flex justify-center gap-2 absolute bottom-full left-0 right-0 -translate-y-4">
      <Image
        width={40}
        height={40}
        className="w-10 h-10 align-bottom"
        unoptimized
        src="/img/logo_mark.png"
        alt="Logo"
      />
      <h1 className="font-semibold text-3xl mt-1 whitespace-nowrap">
        Beutl&nbsp;Admin
      </h1>
    </div>
  );
}
