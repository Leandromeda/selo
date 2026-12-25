package app.selo.contatos;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.provider.ContactsContract;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;

public class SeloBridge {
    private static final String GOOGLE_CONTACTS_PKG = "com.google.android.contacts";
    private final Activity activity;

    public SeloBridge(Activity activity) {
        this.activity = activity;
    }

    @JavascriptInterface
    public boolean openExternalUrl(String url) {
        if (url == null || (!url.startsWith("https://") && !url.startsWith("http://"))) {
            return false;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            return true;
        } catch (ActivityNotFoundException e) {
            return false;
        }
    }

    @JavascriptInterface
    public boolean insertGoogleContact(
            String fullName,
            String phone,
            String instagramHandle,
            String instagramUrl,
            String note
    ) {
        try {
            Intent intent = new Intent(ContactsContract.Intents.Insert.ACTION);
            intent.setType(ContactsContract.RawContacts.CONTENT_TYPE);
            intent.putExtra("finishActivityOnSaveCompleted", true);

            if (fullName != null && !fullName.trim().isEmpty()) {
                intent.putExtra(ContactsContract.Intents.Insert.NAME, fullName.trim());
            }

            if (phone != null && !phone.trim().isEmpty()) {
                intent.putExtra(ContactsContract.Intents.Insert.PHONE, phone.trim());
                intent.putExtra(
                        ContactsContract.Intents.Insert.PHONE_TYPE,
                        ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE
                );
            }

            if (note != null && !note.trim().isEmpty()) {
                intent.putExtra(ContactsContract.Intents.Insert.NOTES, note.trim());
            }

            if (instagramUrl != null && !instagramUrl.trim().isEmpty()) {
                ArrayList<ContentValues> data = new ArrayList<>();
                ContentValues websiteRow = new ContentValues();
                websiteRow.put(
                        ContactsContract.Data.MIMETYPE,
                        ContactsContract.CommonDataKinds.Website.CONTENT_ITEM_TYPE
                );
                websiteRow.put(ContactsContract.CommonDataKinds.Website.URL, instagramUrl.trim());
                websiteRow.put(
                        ContactsContract.CommonDataKinds.Website.TYPE,
                        ContactsContract.CommonDataKinds.Website.TYPE_PROFILE
                );
                data.add(websiteRow);
                intent.putParcelableArrayListExtra(ContactsContract.Intents.Insert.DATA, data);
            }

            // Prefer Google Contatos directly when installed
            Intent googleIntent = new Intent(intent);
            googleIntent.setPackage(GOOGLE_CONTACTS_PKG);
            if (googleIntent.resolveActivity(activity.getPackageManager()) != null) {
                activity.startActivity(googleIntent);
                return true;
            }

            activity.startActivity(intent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public boolean importVCard(String vcfContent, String filename) {
        if (vcfContent == null || vcfContent.isEmpty()) return false;
        try {
            String safeName = sanitizeFilename(filename, "selo-contatos.vcf");
            Uri uri = writeExportFile(vcfContent, safeName);

            // Try opening directly in Google Contatos batch vCard importer
            Intent googleView = new Intent(Intent.ACTION_VIEW);
            googleView.setDataAndType(uri, "text/x-vcard");
            googleView.setPackage(GOOGLE_CONTACTS_PKG);
            googleView.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (googleView.resolveActivity(activity.getPackageManager()) != null) {
                activity.startActivity(googleView);
                return true;
            }

            // Fallback to default vCard viewer/importer
            Intent viewIntent = new Intent(Intent.ACTION_VIEW);
            viewIntent.setDataAndType(uri, "text/x-vcard");
            viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (viewIntent.resolveActivity(activity.getPackageManager()) != null) {
                activity.startActivity(Intent.createChooser(viewIntent, "Importar no Google Contatos"));
                return true;
            }

            // Final fallback: Android share sheet
            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("text/x-vcard");
            shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(Intent.createChooser(shareIntent, "Exportar contatos (.vcf)"));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public boolean exportCsv(String csvContent, String filename) {
        if (csvContent == null || csvContent.isEmpty()) return false;
        try {
            String safeName = sanitizeFilename(filename, "selo-google-contatos.csv");
            Uri uri = writeExportFile(csvContent, safeName);

            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("text/csv");
            shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, "Selo — Google Contatos (CSV)");
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(Intent.createChooser(shareIntent, "Salvar ou compartilhar CSV"));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public void setVaultProtected(boolean enabled) {
        activity.runOnUiThread(() -> {
            if (enabled) {
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            } else {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            }
        });
    }

    private Uri writeExportFile(String content, String filename) throws IOException {
        File dir = new File(activity.getCacheDir(), "exports");
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("Unable to create export cache directory");
        }
        File outFile = new File(dir, filename);
        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
        }
        return FileProvider.getUriForFile(
                activity,
                activity.getPackageName() + ".fileprovider",
                outFile
        );
    }

    private String sanitizeFilename(String name, String fallback) {
        if (name == null || name.trim().isEmpty()) return fallback;
        String clean = name.replaceAll("[^a-zA-Z0-9._-]", "_");
        return clean.isEmpty() ? fallback : clean;
    }
}
