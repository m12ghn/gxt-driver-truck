import { Link } from "@mui/material";

const URL_RE = /(https?:\/\/[^\s<>"]+|www\.[^\s<>"]+)/gi;

// Hiện chữ, biến các đường link (http..., www...) thành link bấm được (mở tab mới).
export default function LinkifiedText({ text }) {
  if (!text) return null;
  const parts = String(text).split(URL_RE);

  return parts.map((part, index) => {
    if (index % 2 === 0) return part;
    // Bỏ dấu câu dính ở cuối link (vd "... xem tại https://abc.vn.")
    const match = part.match(/^(.*?)([.,;:!?)\]]*)$/);
    const url = match[1];
    const tail = match[2];
    const href = url.startsWith("http") ? url : `https://${url}`;
    return (
      <span key={index}>
        <Link
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          sx={{ fontWeight: 600, wordBreak: "break-all" }}
        >
          {url}
        </Link>
        {tail}
      </span>
    );
  });
}
