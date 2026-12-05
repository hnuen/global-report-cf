import { redirect } from "next/navigation";

// Moved into the admin console (/admin). Kept so old bookmarks still work.
export default function Moved() {
  redirect("/admin#subscribers");
}
