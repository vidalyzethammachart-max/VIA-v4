type AuthAlertProps = {
  variant: "success" | "error" | "info";
  message: string;
};

const alertStyles: Record<AuthAlertProps["variant"], string> = {
  success: "border-green-200 bg-green-100 text-green-700",
  error: "border-red-200 bg-red-100 text-red-700",
  info: "border-[#04418b]/20 bg-[#E3ECF8] text-primary dark:border-[#6FA8FF]/30 dark:bg-[#0F2A50] dark:text-[#8DBBFF]",
};

export default function AuthAlert({ variant, message }: AuthAlertProps) {
  return (
    <div
      className={`mb-4 rounded-lg border p-3 text-center text-sm ${alertStyles[variant]}`}
      role={variant === "error" ? "alert" : "status"}
    >
      {message}
    </div>
  );
}
