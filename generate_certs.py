from datetime import datetime, timedelta, timezone
from ipaddress import ip_address
from pathlib import Path
import sys


CERT_DIR = Path(__file__).resolve().parent / "certs"
CERT_PATH = CERT_DIR / "cert.pem"
KEY_PATH = CERT_DIR / "key.pem"


def main() -> None:
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.x509.oid import NameOID
    except ImportError:
        print(
            "The cryptography package is required. Install it with "
            "'python -m pip install cryptography', or use OpenSSL:\n"
            "openssl req -x509 -newkey rsa:2048 -sha256 -days 365 -nodes "
            "-keyout certs/key.pem -out certs/cert.pem -subj \"/CN=localhost\" "
            "-addext \"subjectAltName=DNS:localhost,IP:127.0.0.1\"",
            file=sys.stderr,
        )
        raise SystemExit(1)

    CERT_DIR.mkdir(parents=True, exist_ok=True)
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name(
        [x509.NameAttribute(NameOID.COMMON_NAME, "localhost")]
    )
    now = datetime.now(timezone.utc)
    certificate = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(private_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now)
        .not_valid_after(now + timedelta(days=365))
        .add_extension(
            x509.SubjectAlternativeName(
                [
                    x509.DNSName("localhost"),
                    x509.IPAddress(ip_address("127.0.0.1")),
                ]
            ),
            critical=False,
        )
        .sign(private_key, hashes.SHA256())
    )

    KEY_PATH.write_bytes(
        private_key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.TraditionalOpenSSL,
            encryption_algorithm=serialization.NoEncryption(),
        )
    )
    CERT_PATH.write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
    print(f"Generated {CERT_PATH} and {KEY_PATH} (valid for 365 days).")


if __name__ == "__main__":
    main()
